import { randomUUID } from 'node:crypto'
import { createWriteStream, type WriteStream } from 'node:fs'
import { mkdir, rename, rm, stat, truncate, unlink } from 'node:fs/promises'
import { dirname } from 'node:path'
import { finished } from 'node:stream/promises'
import type { DownloadStatus, NetworkMode } from '@shared/types'
import {
  reduceDownloadState,
  type DownloadState,
  type DownloadTransition
} from './state'
import { isNoSpaceError, toErrorMessage } from './errors'
import { verifyMp4Video } from './ffmpeg'
import {
  buildHeaders,
  HttpError,
  describeHttpError,
  fetchStream,
  isTransientError,
  sleep
} from '../hls/http'

export interface DirectDownloadRequest {
  variantUrl: string
  outputPath: string
  networkMode?: NetworkMode
  userAgent: string
  referer?: string
  redirect?: RequestRedirect
  verifyMp4?: boolean
  refreshUrl?: (signal: AbortSignal) => Promise<string>
}

export interface DirectDownloadSnapshot {
  jobId: string | null
  status: DownloadStatus
  message: string
  bytesDownloaded: number
  totalBytes?: number
  speedBytesPerSecond: number
  percent: number
  outputPath?: string
  error?: string
  startedAt?: number
  updatedAt: number
  canPause: boolean
  canResume: boolean
  canCancel: boolean
  canRetry: boolean
}

export type DirectDownloadEvent = {
  type: 'snapshot'
  snapshot: DirectDownloadSnapshot
}

const IDLE_TIMEOUT_MS = 30_000

/**
 * 暂停时取消连接并保留 .part，继续时使用 Range 续传。
 */
export class DirectDownloadJob {
  readonly id = randomUUID()
  private readonly request: DirectDownloadRequest
  private variantUrl: string
  private readonly emit: (event: DirectDownloadEvent) => void
  private controller: AbortController | null = null
  private state: DownloadState = { status: 'idle', message: '等待开始' }
  private stopRequested = false
  private cancellation?: Promise<void>
  private refreshPending = false
  private running = false
  private totalBytes?: number
  private bytesDownloaded = 0
  private readonly startedAt = Date.now()
  private updatedAt = Date.now()
  private lastEmitAt = 0

  constructor(
    request: DirectDownloadRequest,
    emit: (event: DirectDownloadEvent) => void
  ) {
    this.request = request
    this.variantUrl = request.variantUrl
    this.emit = emit
  }

  getSnapshot(): DirectDownloadSnapshot {
    const percent =
      this.state.status === 'completed'
        ? 100
        : this.totalBytes && this.totalBytes > 0
          ? Math.min(
              99,
              Math.round((this.bytesDownloaded / this.totalBytes) * 100)
            )
          : 0
    const elapsedSeconds = Math.max(
      0.25,
      (Date.now() - this.startedAt) / 1000
    )

    return {
      jobId: this.id,
      status: this.state.status,
      message: this.state.message,
      bytesDownloaded: this.bytesDownloaded,
      totalBytes: this.totalBytes,
      speedBytesPerSecond:
        this.state.status === 'downloading'
          ? Math.round(this.bytesDownloaded / elapsedSeconds)
          : 0,
      percent,
      outputPath: this.request.outputPath,
      error: this.state.error,
      startedAt: this.startedAt,
      updatedAt: this.updatedAt,
      canPause: !this.stopRequested &&
        (this.state.status === 'preparing' || this.state.status === 'downloading'),
      canResume: !this.cancellation && !this.running && this.state.status === 'paused',
      canCancel: !this.cancellation && this.isActive(),
      canRetry: this.state.status === 'failed'
    }
  }

  isActive(): boolean {
    return (
      this.state.status === 'preparing' ||
      this.state.status === 'downloading' ||
      this.state.status === 'paused'
    )
  }

  async start(): Promise<DirectDownloadSnapshot> {
    if (this.running) {
      return this.getSnapshot()
    }
    this.stopRequested = false
    this.transition({ type: 'prepare', message: '准备下载任务' })
    // 新任务不会复用上次进程遗留的 .part。
    await this.runAttempt(true)
    return this.getSnapshot()
  }

  async pause(): Promise<DirectDownloadSnapshot> {
    if (!this.getSnapshot().canPause) {
      return this.getSnapshot()
    }
    this.stopRequested = true
    this.controller?.abort()
    while (this.running) {
      await sleep(40)
    }
    if (!this.cancellation) {
      this.transition({ type: 'pause', message: '已暂停' })
    }
    return this.getSnapshot()
  }

  async resume(): Promise<DirectDownloadSnapshot> {
    if (!this.getSnapshot().canResume) {
      return this.getSnapshot()
    }
    this.stopRequested = false
    this.transition({ type: 'prepare', message: '继续下载' })
    await this.runAttempt()
    return this.getSnapshot()
  }

  async cancel(): Promise<DirectDownloadSnapshot> {
    if (!this.cancellation && this.isActive()) {
      this.stopRequested = true
      this.cancellation = this.finishCancellation()
      this.emitNow()
    }
    await this.cancellation
    return this.getSnapshot()
  }

  private async finishCancellation(): Promise<void> {
    this.controller?.abort()
    while (this.running) {
      await sleep(40)
    }
    await this.removePartFile()
    // 清理完成后才能释放目标路径给下一个任务。
    this.transition({ type: 'cancel' })
  }

  async retry(): Promise<DirectDownloadSnapshot> {
    if (this.state.status !== 'failed') {
      return this.getSnapshot()
    }
    this.stopRequested = false
    this.refreshPending = Boolean(this.request.refreshUrl)
    this.transition({ type: 'prepare', message: '重试下载' })
    await this.runAttempt()
    return this.getSnapshot()
  }

  private transition(
    event: DownloadTransition,
    options: { throttle?: boolean } = {}
  ): void {
    const next = reduceDownloadState(this.state, event)
    if (
      next.status === this.state.status &&
      next.message === this.state.message &&
      next.error === this.state.error
    ) {
      return
    }
    this.state = next
    if (options.throttle) {
      this.emitThrottled()
      return
    }
    this.emitNow()
  }

  private async runAttempt(resetPartial = false): Promise<void> {
    if (this.running) {
      return
    }
    this.running = true
    this.controller = new AbortController()
    const signal = this.controller.signal
    const partPath = this.partPath()

    try {
      await mkdir(dirname(this.request.outputPath), { recursive: true })
      signal.throwIfAborted()
      if (resetPartial) {
        await rm(partPath, { force: true })
      }
      if (this.refreshPending && this.request.refreshUrl) {
        const variantUrl = await this.request.refreshUrl(signal)
        signal.throwIfAborted()
        await rm(partPath, { force: true })
        this.variantUrl = variantUrl
        this.totalBytes = undefined
        this.bytesDownloaded = 0
        this.refreshPending = false
      }
      signal.throwIfAborted()
      if (this.totalBytes === undefined) {
        this.totalBytes = await this.probe(signal)
      }

      let offset = await fileSize(partPath)
      if (this.totalBytes !== undefined && offset > this.totalBytes) {
        await truncate(partPath, 0)
        offset = 0
      }
      if (
        this.totalBytes !== undefined &&
        this.totalBytes > 0 &&
        offset === this.totalBytes
      ) {
        await this.finalize(partPath, signal)
        return
      }

      if (this.stopRequested) {
        return
      }

      this.transition({ type: 'download', message: '下载中' })
      await this.downloadInto(partPath, signal)

      if (this.stopRequested || signal.aborted) {
        return
      }

      const downloaded = await fileSize(partPath)
      if (this.totalBytes !== undefined && downloaded < this.totalBytes) {
        throw new Error('下载未完成，请重试')
      }
      this.bytesDownloaded = downloaded
      await this.finalize(partPath, signal)
    } catch (error) {
      if (this.stopRequested || signal.aborted) {
        return
      }
      if (isNoSpaceError(error)) {
        this.transition({ type: 'no-space', error: toErrorMessage(error) })
        return
      }
      this.transition({ type: 'fail', error: toErrorMessage(error) })
    } finally {
      this.running = false
      this.emitNow()
    }
  }

  private async finalize(partPath: string, signal: AbortSignal): Promise<void> {
    if (this.stopRequested || this.isCancelled()) {
      return
    }
    if (this.request.verifyMp4) {
      try {
        await verifyMp4Video(partPath, signal)
      } catch (error) {
        signal.throwIfAborted()
        await rm(partPath, { force: true })
        throw new Error(`视频号 MP4 校验失败：${toErrorMessage(error)}`)
      }
      signal.throwIfAborted()
    }
    await rename(partPath, this.request.outputPath)
    if (this.isCancelled()) {
      try {
        await unlink(this.request.outputPath)
      } catch {
        // The output file may already be gone.
      }
      return
    }
    this.transition({ type: 'complete' })
  }

  private async downloadInto(
    partPath: string,
    signal: AbortSignal
  ): Promise<void> {
    const maxAttempts = 3
    for (let attempt = 1; ; attempt += 1) {
      const offset = await fileSize(partPath)
      try {
        await this.streamOnce(partPath, offset, signal)
        return
      } catch (error) {
        if (this.stopRequested || signal.aborted || isNoSpaceError(error)) {
          throw error
        }
        if (attempt >= maxAttempts || !isTransientError(error)) {
          throw error
        }
        await sleep(1_000 * 2 ** (attempt - 1))
      }
    }
  }

  private async streamOnce(
    partPath: string,
    offset: number,
    signal: AbortSignal
  ): Promise<void> {
    const headers = buildHeaders({ userAgent: this.request.userAgent, referer: this.request.referer })
    if (offset > 0) {
      headers.Range = `bytes=${offset}-`
    }

    // 读空闲超时：只在「连续 30s 收不到新字节」时中止，不用整体时长误杀大文件。
    const idleController = new AbortController()
    let idleTimer = setTimeout(() => idleController.abort(), IDLE_TIMEOUT_MS)
    const resetIdle = (): void => {
      clearTimeout(idleTimer)
      idleTimer = setTimeout(() => idleController.abort(), IDLE_TIMEOUT_MS)
    }

    try {
      const response = await fetchStream(
        this.variantUrl,
        {
          method: 'GET',
          headers,
          redirect: this.request.redirect ?? 'follow',
          signal: AbortSignal.any([signal, idleController.signal])
        },
        this.request.networkMode ?? 'system'
      )

      if (response.status === 416) {
        await cancelBody(response)
        if (this.totalBytes !== undefined && offset >= this.totalBytes) {
          return
        }
        throw new HttpError(
          416,
          this.variantUrl,
          'HTTP 416：Range 超出资源范围'
        )
      }
      if (!response.ok) {
        await cancelBody(response)
        throw makeHttpError(
          response.status,
          response.statusText,
          this.variantUrl
        )
      }

      const total = totalFromResponse(response)
      if (total !== undefined) {
        this.totalBytes = total
      }
      const appendable = response.status === 206 && offset > 0
      if (!appendable) {
        this.bytesDownloaded = 0
      }

      const body = response.body
      if (!body) {
        throw new Error('视频响应没有内容')
      }

      const writer: WriteStream = createWriteStream(
        partPath,
        appendable ? { flags: 'r+', start: offset } : { flags: 'w' }
      )
      let writeError: Error | null = null
      writer.on('error', (error) => {
        writeError = error
      })

      let position = appendable ? offset : 0
      const reader = body.getReader()
      try {
        for (;;) {
          const { done, value } = await reader.read()
          if (done) {
            break
          }
          resetIdle()
          if (!value || value.byteLength === 0) {
            continue
          }
          if (writeError) {
            throw writeError
          }
          if (!writer.write(Buffer.from(value))) {
            await waitDrain(writer)
          }
          position += value.byteLength
          this.bytesDownloaded = position
          this.emitThrottled()
        }
        writer.end()
        await finished(writer)
      } catch (error) {
        writer.destroy()
        await finished(writer).catch(() => undefined)
        throw error
      } finally {
        reader.releaseLock()
      }

      if (writeError) {
        throw writeError
      }
      if (this.totalBytes !== undefined && position < this.totalBytes) {
        throw new Error('连接提前结束，下载不完整')
      }
    } catch (error) {
      if (idleController.signal.aborted && !signal.aborted) {
        throw new Error(
          `下载停滞：${IDLE_TIMEOUT_MS / 1000} 秒内没有收到新数据`
        )
      }
      throw error
    } finally {
      clearTimeout(idleTimer)
    }
  }

  private async probe(signal: AbortSignal): Promise<number | undefined> {
    const timeout = AbortSignal.timeout(20_000)
    try {
      const response = await fetchStream(
        this.variantUrl,
        {
          method: 'GET',
          headers: buildHeaders(
            { userAgent: this.request.userAgent, referer: this.request.referer },
            { start: 0, end: 0 }
          ),
          redirect: this.request.redirect ?? 'follow',
          signal: AbortSignal.any([signal, timeout])
        },
        this.request.networkMode ?? 'system'
      )
      if (!response.ok) {
        await cancelBody(response)
        throw makeHttpError(
          response.status,
          response.statusText,
          this.variantUrl
        )
      }
      const total = totalFromResponse(response)
      await cancelBody(response)
      return total
    } catch (error) {
      if (timeout.aborted && !signal.aborted) {
        throw new Error('探测视频信息超时（20 秒）')
      }
      throw error
    }
  }

  private isCancelled(): boolean {
    return this.cancellation !== undefined
  }

  private partPath(): string {
    return `${this.request.outputPath}.part`
  }

  private async removePartFile(): Promise<void> {
    try {
      await unlink(this.partPath())
    } catch {
      // The part file may not exist.
    }
  }

  private emitThrottled(): void {
    const now = Date.now()
    if (now - this.lastEmitAt < 100) {
      return
    }
    this.lastEmitAt = now
    this.emitNow()
  }

  private emitNow(): void {
    this.updatedAt = Date.now()
    this.emit({ type: 'snapshot', snapshot: this.getSnapshot() })
  }
}

function totalFromResponse(response: Response): number | undefined {
  const contentRange = response.headers.get('content-range')
  if (contentRange) {
    const match = /\/(\d+)\s*$/.exec(contentRange)
    if (match) {
      return Number(match[1])
    }
  }
  if (response.status === 200) {
    const length = response.headers.get('content-length')
    if (length) {
      const value = Number(length)
      if (Number.isFinite(value) && value > 0) {
        return value
      }
    }
  }
  return undefined
}

function makeHttpError(
  status: number,
  statusText: string,
  url: string
): HttpError {
  const error = new HttpError(
    status,
    url,
    `HTTP ${status} ${statusText || ''}`.trim()
  )
  error.message = describeHttpError(error)
  return error
}

async function cancelBody(response: Response): Promise<void> {
  try {
    await response.body?.cancel()
  } catch {
    // The body may already be closed.
  }
}

async function waitDrain(writer: WriteStream): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const onDrain = (): void => {
      writer.off('error', onError)
      resolve()
    }
    const onError = (error: Error): void => {
      writer.off('drain', onDrain)
      reject(error)
    }
    writer.once('drain', onDrain)
    writer.once('error', onError)
  })
}

async function fileSize(path: string): Promise<number> {
  try {
    const info = await stat(path)
    return info.isFile() ? info.size : 0
  } catch {
    return 0
  }
}


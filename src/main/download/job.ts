import { randomUUID } from 'node:crypto'
import {
  mkdir,
  rename,
  rm,
  stat,
  unlink,
  writeFile
} from 'node:fs/promises'
import { createDecipheriv } from 'node:crypto'
import { dirname, join } from 'node:path'
import { app } from 'electron'
import {
  idleDownloadSnapshot,
  type DownloadEvent,
  type DownloadSnapshot,
  type DownloadSegmentState,
  type SegmentInfo,
  type StartDownloadRequest
} from '@shared/types'
import {
  reduceDownloadState,
  type DownloadState,
  type DownloadTransition
} from './state'
import type { InspectionSession } from '../hls/session'
import {
  fetchResource,
  isTransientError,
  sleep
} from '../hls/http'
import { concatFiles, remuxOrTranscode } from './ffmpeg'
import { isNoSpaceError, toErrorMessage } from './errors'

type Scope = 'video' | 'audio'

interface DownloadTask {
  id: string
  scope: Scope
  url: string
  range?: { start: number; end: number }
  keyUri?: string
  ivHex?: string
  outputPath: string
  segmentIndex?: number
}

interface TaskSet {
  tasks: DownloadTask[]
  videoFiles: string[]
  audioFiles: string[]
  duration: number
}

export function downloadTempRoot(): string {
  return join(app.getPath('temp'), 'm3u8-agent')
}

export async function cleanStaleDownloadTemp(): Promise<void> {
  const root = downloadTempRoot()
  await rm(root, { recursive: true, force: true })
  await mkdir(root, { recursive: true })
}

export class DownloadJob {
  readonly id = randomUUID()
  private readonly session: InspectionSession
  private readonly request: StartDownloadRequest
  private readonly tempDir = join(downloadTempRoot(), this.id)
  private readonly emit: (event: DownloadEvent) => void
  private controller: AbortController | null = null
  private state: DownloadState = {
    status: 'idle',
    message: '等待开始'
  }
  private stopRequested = false
  private running = false
  private tasks: DownloadTask[] = []
  private pendingTasks: DownloadTask[] = []
  private videoFiles: string[] = []
  private audioFiles: string[] = []
  private nextTaskIndex = 0
  private activeTasks = 0
  private completedSegments = 0
  private failedSegments = 0
  private bytesDownloaded = 0
  private readonly startedAt = Date.now()
  private updatedAt = Date.now()
  private lastProgressAt = 0
  private finalizingFraction = 0

  constructor(
    session: InspectionSession,
    request: StartDownloadRequest,
    emit: (event: DownloadEvent) => void
  ) {
    this.session = session
    this.request = request
    this.emit = emit
  }

  getSnapshot(): DownloadSnapshot {
    const total = this.tasks.length
    const completed = this.completedSegments
    const percent =
      this.state.status === 'completed'
        ? 100
        : this.state.status === 'finalizing'
          ? 95 + Math.round(this.finalizingFraction * 4)
          : total > 0
            ? Math.min(94, Math.round((completed / total) * 90))
            : 0
    const elapsedSeconds = Math.max(
      0.25,
      (Date.now() - this.startedAt) / 1000
    )

    return {
      jobId: this.id,
      status: this.state.status,
      message: this.state.message,
      totalSegments: total,
      completedSegments: completed,
      failedSegments: this.failedSegments,
      bytesDownloaded: this.bytesDownloaded,
      speedBytesPerSecond:
        this.state.status === 'downloading'
          ? Math.round(this.bytesDownloaded / elapsedSeconds)
          : 0,
      percent,
      outputPath: this.request.outputPath,
      error: this.state.error,
      startedAt: this.startedAt,
      updatedAt: this.updatedAt,
      canPause: this.state.status === 'downloading',
      canResume: this.state.status === 'paused',
      canCancel:
        this.state.status === 'preparing' ||
        this.state.status === 'downloading' ||
        this.state.status === 'paused' ||
        this.state.status === 'finalizing',
      canRetry: this.state.status === 'failed'
    }
  }

  isActive(): boolean {
    return (
      this.state.status === 'preparing' ||
      this.state.status === 'downloading' ||
      this.state.status === 'paused' ||
      this.state.status === 'finalizing'
    )
  }

  async start(): Promise<DownloadSnapshot> {
    if (this.running) {
      return this.getSnapshot()
    }
    this.stopRequested = false
    this.transition({ type: 'prepare', message: '准备下载任务' })
    await this.runAttempt()
    return this.getSnapshot()
  }

  async pause(): Promise<DownloadSnapshot> {
    if (this.state.status !== 'downloading') {
      return this.getSnapshot()
    }
    this.stopRequested = true
    this.transition({ type: 'pause', message: '等待在途切片完成' })
    while (this.running) {
      await sleep(40)
    }
    this.transition({ type: 'pause', message: '已暂停' })
    return this.getSnapshot()
  }

  async resume(): Promise<DownloadSnapshot> {
    if (this.state.status !== 'paused') {
      return this.getSnapshot()
    }
    this.stopRequested = false
    this.transition({ type: 'prepare', message: '继续下载' })
    await this.runAttempt()
    return this.getSnapshot()
  }

  async cancel(): Promise<DownloadSnapshot> {
    this.stopRequested = true
    this.controller?.abort()
    this.transition({ type: 'cancel' })
    await this.removeTempDirectory()
    await this.removePartFile()
    return this.getSnapshot()
  }

  async retry(): Promise<DownloadSnapshot> {
    if (this.state.status !== 'failed') {
      return this.getSnapshot()
    }
    this.stopRequested = false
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

  private async runAttempt(): Promise<void> {
    if (this.running) {
      return
    }
    this.running = true
    this.controller = new AbortController()
    this.nextTaskIndex = 0
    this.activeTasks = 0
    this.completedSegments = 0
    this.failedSegments = 0
    this.bytesDownloaded = 0
    this.finalizingFraction = 0

    try {
      const taskSet = await this.buildTaskSet()
      this.tasks = taskSet.tasks
      this.videoFiles = taskSet.videoFiles
      this.audioFiles = taskSet.audioFiles
      this.pendingTasks = []

      for (const task of this.tasks) {
        const size = await fileSize(task.outputPath)
        if (size > 0) {
          this.completedSegments += 1
          this.bytesDownloaded += size
        } else {
          this.pendingTasks.push(task)
        }
      }

      if (this.stopRequested) {
        return
      }

      if (this.completedSegments < this.tasks.length) {
        this.transition({
          type: 'download',
          message: `下载切片 ${this.completedSegments} / ${this.tasks.length}`
        })
        await this.runPool()
      }

      if (this.stopRequested || this.state.status === 'paused') {
        return
      }
      if (this.failedSegments > 0) {
        throw new Error('部分切片下载失败')
      }

      await this.finalize(taskSet)
    } catch (error) {
      if (this.state.status === 'cancelled') {
        return
      }
      if (this.stopRequested) {
        this.transition({ type: 'pause', message: '已暂停' })
        return
      }
      if (isNoSpaceError(error)) {
        this.transition({
          type: 'no-space',
          error: toErrorMessage(error)
        })
        return
      }

      this.transition({ type: 'fail', error: toErrorMessage(error) })
    } finally {
      this.running = false
      this.updatedAt = Date.now()
      this.emitNow()
    }
  }

  private async runPool(): Promise<void> {
    const signal = this.controller?.signal
    if (!signal) {
      throw new Error('下载任务未初始化')
    }

    await new Promise<void>((resolve, reject) => {
      let settled = false
      const finish = (error?: unknown): void => {
        if (settled) {
          return
        }
        settled = true
        if (error) {
          reject(error)
        } else {
          resolve()
        }
      }

      const schedule = (): void => {
        if (settled) {
          return
        }
        if (this.state.status === 'cancelled') {
          finish(createAbortError())
          return
        }
        if (this.stopRequested) {
          if (this.activeTasks === 0) {
            finish()
          }
          return
        }

        while (
          this.activeTasks < this.request.concurrency &&
          this.nextTaskIndex < this.pendingTasks.length
        ) {
          const task = this.pendingTasks[this.nextTaskIndex]
          this.nextTaskIndex += 1
          this.activeTasks += 1

          void this.runTask(task, signal)
            .then(() => {
              this.activeTasks -= 1
              this.completedSegments += 1
              this.updatedAt = Date.now()
              this.transition(
                {
                  type: 'download',
                  message: `下载切片 ${this.completedSegments} / ${this.tasks.length}`
                },
                { throttle: true }
              )
              schedule()
            })
            .catch((error) => {
              this.activeTasks -= 1
              if (
                this.state.status === 'cancelled' ||
                (signal.aborted && !this.stopRequested)
              ) {
                finish(createAbortError())
                return
              }
              this.emitSegment(
                task,
                'failed',
                undefined,
                toErrorMessage(error)
              )
              if (isNoSpaceError(error)) {
                this.stopRequested = true
                this.transition({
                  type: 'no-space',
                  error: toErrorMessage(error)
                })
                if (this.activeTasks === 0) {
                  finish()
                }
                return
              }
              this.failedSegments += 1
              finish(error)
            })
        }

        if (
          this.nextTaskIndex >= this.pendingTasks.length &&
          this.activeTasks === 0
        ) {
          finish()
        }
      }

      schedule()
    })
  }

  private async runTask(
    task: DownloadTask,
    signal: AbortSignal
  ): Promise<void> {
    const existing = await fileSize(task.outputPath)
    if (existing > 0) {
      return
    }

    this.emitSegment(task, 'downloading')
    const response = await this.fetchWithRetry(task, signal)
    const clearData = response.data
    const output = task.keyUri
      ? await this.decrypt(task, clearData)
      : Buffer.from(clearData)

    if (output.byteLength === 0) {
      throw new Error('切片内容为空')
    }

    const partPath = `${task.outputPath}.part`
    await mkdir(join(this.tempDir, task.scope), { recursive: true })
    await writeFile(partPath, output, { mode: 0o600 })
    await rename(partPath, task.outputPath)
    this.bytesDownloaded += output.byteLength
    this.emitSegment(task, 'done', output.byteLength)
  }

  private async fetchWithRetry(
    task: DownloadTask,
    signal: AbortSignal
  ): Promise<{ data: Uint8Array }> {
    const maxAttempts = 4
    let lastError: unknown

    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      if (this.stopRequested || this.state.status === 'cancelled') {
        throw createAbortError()
      }
      try {
        return await fetchResource(
          task.url,
          this.session.getHeaders(),
          task.range,
          30_000,
          signal,
          this.session.getNetworkMode()
        )
      } catch (error) {
        lastError = error
        if (this.stopRequested || signal.aborted) {
          throw createAbortError()
        }
        if (attempt >= maxAttempts || !isTransientError(error)) {
          break
        }
        const delay = [1_000, 2_000, 4_000][attempt - 1] || 4_000
        await sleep(delay + Math.round(Math.random() * 250))
      }
    }

    throw lastError instanceof Error ? lastError : new Error('切片下载失败')
  }

  private async decrypt(
    task: DownloadTask,
    data: Uint8Array
  ): Promise<Buffer> {
    if (!task.keyUri) {
      return Buffer.from(data)
    }
    if (!task.ivHex) {
      throw new Error('AES-128 切片缺少 IV')
    }
    const key = await this.session.getKeyBuffer(task.keyUri)
    const decipher = createDecipheriv(
      'aes-128-cbc',
      key,
      Buffer.from(task.ivHex, 'hex')
    )
    return Buffer.concat([decipher.update(data), decipher.final()])
  }

  private async finalize(taskSet: TaskSet): Promise<void> {
    if (this.videoFiles.length === 0) {
      throw new Error('没有可导出的视频切片')
    }

    this.transition({ type: 'finalize', message: '合并并封装 MP4' })
    this.finalizingFraction = 0

    const summary = this.session.getSummary()
    const videoExtension =
      summary.container === 'fmp4' ? 'mp4' : 'ts'
    const videoPath = join(this.tempDir, `video.${videoExtension}`)
    const audioSegments = this.session.getAudioSegments()
    const audioExtension = audioSegments.some((segment) => segment.map)
      ? 'm4a'
      : audioSegments.every((segment) => /\.aac(?:$|\?)/i.test(segment.url))
        ? 'aac'
        : 'ts'
    const audioPath =
      this.audioFiles.length > 0
        ? join(this.tempDir, `audio.${audioExtension}`)
        : undefined
    await Promise.all([
      concatFiles(this.videoFiles, videoPath),
      audioPath ? concatFiles(this.audioFiles, audioPath) : Promise.resolve()
    ])

    const partPath = outputPartPath(this.request.outputPath)
    await mkdir(dirname(partPath), { recursive: true })
    await this.removeFile(partPath)

    await remuxOrTranscode({
      videoPath,
      audioPath,
      outputPath: partPath,
      mode: this.request.transcodeMode,
      duration: taskSet.duration,
      signal: this.controller?.signal || new AbortController().signal,
      onProgress: (fraction) => {
        this.finalizingFraction = Math.min(1, Math.max(0, fraction))
        this.transition(
          {
            type: 'finalize',
            message: `封装 MP4 ${Math.round(this.finalizingFraction * 100)}%`
          },
          { throttle: true }
        )
      }
    })

    await rename(partPath, this.request.outputPath)
    await this.removeTempDirectory()
    this.finalizingFraction = 1
    this.transition({ type: 'complete' })
    this.completedSegments = this.tasks.length
    this.emitNow()
  }

  private async buildTaskSet(): Promise<TaskSet> {
    const videoSegments = this.session.getVideoSegments()
    const audioSegments = this.session.getAudioSegments()
    const tasks: DownloadTask[] = []
    const videoFiles: string[] = []
    const audioFiles: string[] = []

    addScopeTasks(this.tempDir, 'video', videoSegments, tasks, videoFiles)
    addScopeTasks(this.tempDir, 'audio', audioSegments, tasks, audioFiles)

    return {
      tasks,
      videoFiles,
      audioFiles,
      duration: this.session.getSummary().duration
    }
  }

  private async removeTempDirectory(): Promise<void> {
    await rm(this.tempDir, { recursive: true, force: true })
  }

  private async removePartFile(): Promise<void> {
    await this.removeFile(outputPartPath(this.request.outputPath))
  }

  private async removeFile(path: string): Promise<void> {
    try {
      await unlink(path)
    } catch {
      // The file may not exist.
    }
  }

  private emitThrottled(): void {
    const now = Date.now()
    if (now - this.lastProgressAt < 80) {
      return
    }
    this.lastProgressAt = now
    this.emitNow()
  }

  private emitNow(): void {
    this.updatedAt = Date.now()
    this.emit({
      type: 'snapshot',
      snapshot: this.getSnapshot()
    })
  }

  private emitSegment(
    task: DownloadTask,
    status: DownloadSegmentState['status'],
    bytes?: number,
    error?: string
  ): void {
    if (task.segmentIndex === undefined) {
      return
    }
    this.emit({
      type: 'segment',
      segment: {
        scope: task.scope,
        index: task.segmentIndex,
        status,
        bytes,
        error
      }
    })
  }
}

export class DownloadManager {
  private current: DownloadJob | null = null
  private readonly emit: (event: DownloadEvent) => void

  constructor(emit: (event: DownloadEvent) => void) {
    this.emit = emit
  }

  async start(
    session: InspectionSession,
    request: StartDownloadRequest
  ): Promise<DownloadSnapshot> {
    if (this.current?.isActive()) {
      throw new Error('已有下载任务正在进行')
    }
    if (!Number.isFinite(request.concurrency)) {
      throw new Error('并发数无效')
    }
    request.concurrency = Math.min(
      32,
      Math.max(1, Math.round(request.concurrency))
    )

    this.current = new DownloadJob(session, request, this.emit)
    void this.current.start()
    return this.current.getSnapshot()
  }

  pause(): Promise<DownloadSnapshot> {
    return this.current?.pause() ?? Promise.resolve(idleDownloadSnapshot())
  }

  resume(): Promise<DownloadSnapshot> {
    return this.current?.resume() ?? Promise.resolve(idleDownloadSnapshot())
  }

  cancel(): Promise<DownloadSnapshot> {
    return this.current?.cancel() ?? Promise.resolve(idleDownloadSnapshot())
  }

  retry(): Promise<DownloadSnapshot> {
    return this.current?.retry() ?? Promise.resolve(idleDownloadSnapshot())
  }

  snapshot(): DownloadSnapshot {
    return this.current?.getSnapshot() ?? idleDownloadSnapshot()
  }

  hasActiveJob(): boolean {
    return this.current?.isActive() ?? false
  }

  async cancelForQuit(): Promise<void> {
    if (this.current?.isActive()) {
      await this.current.cancel()
    }
  }
}

function addScopeTasks(
  tempDir: string,
  scope: Scope,
  segments: SegmentInfo[],
  tasks: DownloadTask[],
  files: string[]
): void {
  if (segments.length === 0) {
    return
  }
  let lastMapKey = ''
  let counter = 0

  for (const segment of segments) {
    if (segment.map) {
      const mapKey = [
        segment.map.url,
        segment.map.byteRange?.offset ?? '',
        segment.map.byteRange?.length ?? ''
      ].join('|')
      if (mapKey !== lastMapKey) {
        lastMapKey = mapKey
        const outputPath = join(
          tempDir,
          scope === 'video' ? 'video' : 'audio',
          `${String(counter).padStart(6, '0')}-init.bin`
        )
        tasks.push({
          id: `${scope}-init-${counter}`,
          scope,
          url: segment.map.url,
          range: toRequestRange(segment.map.byteRange),
          keyUri: segment.map.keyUri,
          ivHex: segment.map.ivHex,
          outputPath
        })
        files.push(outputPath)
        counter += 1
      }
    }

    const outputPath = join(
      tempDir,
      scope === 'video' ? 'video' : 'audio',
      `${String(counter).padStart(6, '0')}.bin`
    )
    tasks.push({
      id: `${scope}-${segment.index}`,
      scope,
      url: segment.url,
      range: toRequestRange(segment.byteRange),
      keyUri: segment.keyUri,
      ivHex: segment.ivHex,
      outputPath,
      segmentIndex: segment.index
    })
    files.push(outputPath)
    counter += 1
  }
}

function outputPartPath(outputPath: string): string {
  return outputPath.replace(/\.mp4$/i, '') + '.part.mp4'
}

function toRequestRange(
  range: { length: number; offset: number } | undefined
): { start: number; end: number } | undefined {
  if (!range) {
    return undefined
  }
  return {
    start: range.offset,
    end: range.offset + range.length - 1
  }
}

async function fileSize(path: string): Promise<number> {
  try {
    const info = await stat(path)
    return info.isFile() ? info.size : 0
  } catch {
    return 0
  }
}

function createAbortError(): Error {
  const error = new Error('操作已取消')
  error.name = 'AbortError'
  return error
}


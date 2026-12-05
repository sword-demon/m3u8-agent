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
import type {
  DownloadEvent,
  DownloadSnapshot,
  DownloadSegmentState,
  SegmentInfo,
  StartDownloadRequest,
  TranscodeMode
} from '@shared/types'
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
  kind: 'init' | 'segment'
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
  private status: DownloadSnapshot['status'] = 'idle'
  private message = '等待开始'
  private error: string | undefined
  private paused = false
  private cancelled = false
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
  private totalBytes = 0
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
      this.status === 'completed'
        ? 100
        : this.status === 'finalizing'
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
      status: this.status,
      message: this.message,
      totalSegments: total,
      completedSegments: completed,
      failedSegments: this.failedSegments,
      bytesDownloaded: this.bytesDownloaded,
      speedBytesPerSecond:
        this.status === 'downloading'
          ? Math.round(this.bytesDownloaded / elapsedSeconds)
          : 0,
      percent,
      outputPath: this.request.outputPath,
      error: this.error,
      startedAt: this.startedAt,
      updatedAt: this.updatedAt,
      canPause: this.status === 'downloading',
      canResume: this.status === 'paused',
      canCancel:
        this.status === 'preparing' ||
        this.status === 'downloading' ||
        this.status === 'paused' ||
        this.status === 'finalizing',
      canRetry: this.status === 'failed'
    }
  }

  isActive(): boolean {
    return (
      this.status === 'preparing' ||
      this.status === 'downloading' ||
      this.status === 'paused' ||
      this.status === 'finalizing'
    )
  }

  async start(): Promise<DownloadSnapshot> {
    if (this.running) {
      return this.getSnapshot()
    }
    this.cancelled = false
    this.paused = false
    this.error = undefined
    this.status = 'preparing'
    this.message = '准备下载任务'
    this.emitNow()
    await this.runAttempt()
    return this.getSnapshot()
  }

  async pause(): Promise<DownloadSnapshot> {
    if (this.status !== 'downloading') {
      return this.getSnapshot()
    }
    this.paused = true
    this.message = '等待在途切片完成'
    this.emitNow()
    while (this.running) {
      await sleep(40)
    }
    const finalStatus = this.getSnapshot().status
    if (!this.cancelled && finalStatus !== 'failed') {
      this.status = 'paused'
      this.message = '已暂停'
      this.emitNow()
    }
    return this.getSnapshot()
  }

  async resume(): Promise<DownloadSnapshot> {
    if (this.status !== 'paused') {
      return this.getSnapshot()
    }
    this.paused = false
    this.error = undefined
    this.status = 'preparing'
    this.message = '继续下载'
    this.emitNow()
    await this.runAttempt()
    return this.getSnapshot()
  }

  async cancel(): Promise<DownloadSnapshot> {
    this.cancelled = true
    this.paused = false
    this.controller?.abort()
    this.status = 'cancelled'
    this.message = '已取消'
    this.error = undefined
    await this.removeTempDirectory()
    await this.removePartFile()
    this.emitNow()
    return this.getSnapshot()
  }

  async retry(): Promise<DownloadSnapshot> {
    if (this.status !== 'failed') {
      return this.getSnapshot()
    }
    this.cancelled = false
    this.paused = false
    this.error = undefined
    this.status = 'preparing'
    this.message = '重试下载'
    this.emitNow()
    await this.runAttempt()
    return this.getSnapshot()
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
      this.totalBytes = 0

      for (const task of this.tasks) {
        const size = await fileSize(task.outputPath)
        if (size > 0) {
          this.completedSegments += 1
          this.bytesDownloaded += size
        } else {
          this.pendingTasks.push(task)
        }
      }
      this.totalBytes = this.bytesDownloaded

      if (this.cancelled) {
        return
      }

      if (this.completedSegments < this.tasks.length) {
        this.status = 'downloading'
        this.message = `下载切片 0 / ${this.tasks.length}`
        this.emitNow()
        await this.runPool(taskSet)
      }

      if (this.cancelled || this.paused) {
        return
      }
      if (this.failedSegments > 0) {
        throw new Error('部分切片下载失败')
      }

      await this.finalize(taskSet)
    } catch (error) {
      if (
        this.cancelled ||
        this.controller?.signal.aborted
      ) {
        this.status = 'cancelled'
        this.message = '已取消'
        await this.removeTempDirectory()
        return
      }

      if (isNoSpaceError(error)) {
        this.status = 'paused'
        this.paused = true
        this.message = '磁盘空间不足，清理空间后可继续'
        this.error = toErrorMessage(error)
        this.emitNow()
        return
      }

      this.status = 'failed'
      this.message = '下载失败'
      this.error = toErrorMessage(error)
      this.emitNow()
    } finally {
      this.running = false
      this.updatedAt = Date.now()
      this.emitNow()
    }
  }

  private async runPool(taskSet: TaskSet): Promise<void> {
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
        if (this.cancelled) {
          finish(createAbortError())
          return
        }
        if (this.paused) {
          if (this.activeTasks === 0) {
            this.status = 'paused'
            this.message = '已暂停'
            this.emitNow()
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

          void this.runTask(task, signal, taskSet)
            .then(() => {
              this.activeTasks -= 1
              this.completedSegments += 1
              this.updatedAt = Date.now()
              this.message = `下载切片 ${this.completedSegments} / ${this.tasks.length}`
              this.emitThrottled()
              schedule()
            })
            .catch((error) => {
              this.activeTasks -= 1
              if (this.cancelled || signal.aborted) {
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
                this.paused = true
                this.status = 'paused'
                this.message = '磁盘空间不足，清理空间后可继续'
                this.error = toErrorMessage(error)
                this.emitNow()
                if (this.activeTasks === 0) {
                  finish()
                } else {
                  schedule()
                }
                return
              }
              this.failedSegments += 1
              this.error ||= toErrorMessage(error)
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
    signal: AbortSignal,
    taskSet: TaskSet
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
    this.totalBytes += output.byteLength
    this.emitSegment(task, 'done', output.byteLength)
  }

  private async fetchWithRetry(
    task: DownloadTask,
    signal: AbortSignal
  ): Promise<{ data: Uint8Array }> {
    const maxAttempts = 4
    let lastError: unknown

    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      if (this.cancelled) {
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
        if (this.cancelled || signal.aborted) {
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

    this.status = 'finalizing'
    this.message = '合并并封装 MP4'
    this.finalizingFraction = 0
    this.emitNow()

    const summary = this.session.getSummary()
    const videoExtension =
      summary.container === 'fmp4' ? 'mp4' : 'ts'
    const videoPath = join(this.tempDir, `video.${videoExtension}`)
    await concatFiles(this.videoFiles, videoPath)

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
    if (audioPath) {
      await concatFiles(this.audioFiles, audioPath)
    }

    const partPath = outputPartPath(this.request.outputPath)
    await mkdir(dirname(partPath), { recursive: true })
    await this.removeFile(partPath)

    await remuxOrTranscode({
      videoPath,
      audioPath,
      outputPath: partPath,
      mode: this.request.transcodeMode as TranscodeMode,
      duration: taskSet.duration,
      signal: this.controller?.signal || new AbortController().signal,
      onProgress: (fraction) => {
        this.finalizingFraction = Math.min(1, Math.max(0, fraction))
        this.message = `封装 MP4 ${Math.round(this.finalizingFraction * 100)}%`
        this.emitThrottled()
      }
    })

    await rename(partPath, this.request.outputPath)
    await this.removeTempDirectory()
    this.status = 'completed'
    this.message = '导出完成'
    this.error = undefined
    this.finalizingFraction = 1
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
    return this.current?.pause() ?? Promise.resolve(idleSnapshot())
  }

  resume(): Promise<DownloadSnapshot> {
    return this.current?.resume() ?? Promise.resolve(idleSnapshot())
  }

  cancel(): Promise<DownloadSnapshot> {
    return this.current?.cancel() ?? Promise.resolve(idleSnapshot())
  }

  retry(): Promise<DownloadSnapshot> {
    return this.current?.retry() ?? Promise.resolve(idleSnapshot())
  }

  snapshot(): DownloadSnapshot {
    return this.current?.getSnapshot() ?? idleSnapshot()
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
          kind: 'init',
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
      kind: 'segment',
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

function idleSnapshot(): DownloadSnapshot {
  return {
    jobId: null,
    status: 'idle',
    message: '等待开始',
    totalSegments: 0,
    completedSegments: 0,
    failedSegments: 0,
    bytesDownloaded: 0,
    speedBytesPerSecond: 0,
    percent: 0,
    updatedAt: Date.now(),
    canPause: false,
    canResume: false,
    canCancel: false,
    canRetry: false
  }
}

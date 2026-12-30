import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import type {
  AppSettings,
  DownloadEvent,
  DownloadSnapshot,
  DownloadStatus,
  InspectRequest,
  InspectResult,
  StartDownloadRequest
} from '@shared/types'
import { CHANNELS_REFERER, CHANNELS_USER_AGENT, channelsShareUrl, parseChannelsShare } from '@shared/channels'
import { DOUYIN_USER_AGENT, douyinVideoUrl, parseDouyinShare } from '@shared/douyin'
import { DEFAULT_SETTINGS } from '@shared/settings'
import {
  TWITTER_USER_AGENT,
  type InspectTweetRequest,
  type TwitterTweetResult
} from '@shared/twitter'
import type {
  DirectDownloadRequest,
  DirectDownloadEvent,
  DirectDownloadSnapshot
} from '../download/direct'
import {
  TASK_TERMINAL_STATUSES,
  type SubmitTaskRequest,
  type TaskEvent,
  type TaskKind,
  type TaskResult,
  type TaskSnapshot,
  type TaskStatus
} from '@shared/tasks'
import type { inspectChannels } from '../channels/api'
import type { inspectDouyin } from '../douyin/api'
import type { InspectionSession } from '../hls/session'
import {
  createOutputPathClaims,
  mapEngineSnapshot,
  pickTweetDownload,
  suggestedHlsFileName,
  suggestedTweetFileName,
  type OutputPathClaims,
  type TaskSnapshotBase,
  type TweetDownloadPick
} from './plan'

export interface HlsInspection {
  session: InspectionSession
  summary: InspectResult
}

export interface HlsJobEngine {
  getSnapshot(): DownloadSnapshot
  start(): Promise<DownloadSnapshot>
  pause(): Promise<DownloadSnapshot>
  resume(): Promise<DownloadSnapshot>
  cancel(): Promise<DownloadSnapshot>
  retry(): Promise<DownloadSnapshot>
  isActive(): boolean
}

export interface DirectJobEngine {
  getSnapshot(): DirectDownloadSnapshot
  start(): Promise<DirectDownloadSnapshot>
  pause(): Promise<DirectDownloadSnapshot>
  resume(): Promise<DirectDownloadSnapshot>
  cancel(): Promise<DirectDownloadSnapshot>
  retry(): Promise<DirectDownloadSnapshot>
  isActive(): boolean
}

export interface TaskManagerDeps {
  emit: (event: TaskEvent) => void
  inspectHls: (request: InspectRequest) => Promise<HlsInspection>
  inspectTweet: (request: InspectTweetRequest) => Promise<TwitterTweetResult>
  inspectChannels: typeof inspectChannels
  inspectDouyin: typeof inspectDouyin
  registerSession: (session: InspectionSession) => void
  removeSession: (sessionId: string) => void
  getSettings: () => AppSettings
  resolveDownloadDir: () => Promise<string>
  isFfmpegAvailable: () => Promise<boolean>
  createHlsJob: (
    session: InspectionSession,
    request: StartDownloadRequest,
    emit: (event: DownloadEvent) => void
  ) => HlsJobEngine
  createDirectJob: (
    request: DirectDownloadRequest,
    emit: (event: DirectDownloadEvent) => void
  ) => DirectJobEngine
}

interface TaskRecord {
  snapshot: TaskSnapshot
  request: SubmitTaskRequest & { url: string }
  token?: AbortController
  result?: TaskResult
  sessionId?: string
  claimedPath?: string
  hlsEngine?: HlsJobEngine
  directEngine?: DirectJobEngine
  everDownloaded: boolean
}

const INSPECTING_MESSAGE: Record<TaskKind, string> = {
  hls: '正在解析 m3u8 清单',
  tweet: '正在解析推文',
  channels: '正在解析视频号分享链接',
  douyin: '正在解析抖音分享链接'
}

function isTerminal(status: TaskStatus): boolean {
  return TASK_TERMINAL_STATUSES.includes(status)
}

function toErrorMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error ?? '')
  return message.trim() || '未知错误'
}

function clampConcurrency(value: number): number {
  if (!Number.isFinite(value)) {
    return DEFAULT_SETTINGS.concurrency
  }
  const rounded = Math.round(value)
  if (rounded < 2) {
    return 2
  }
  if (rounded > 32) {
    return 32
  }
  return rounded
}

export class TaskManager {
  private readonly deps: TaskManagerDeps
  private readonly records = new Map<string, TaskRecord>()
  private readonly order: string[] = []
  private readonly claims: OutputPathClaims

  constructor(deps: TaskManagerDeps) {
    this.deps = deps
    this.claims = createOutputPathClaims((path) => existsSync(path))
  }

  submit(request: SubmitTaskRequest): TaskSnapshot {
    if (request.kind !== 'hls' && request.kind !== 'tweet' && request.kind !== 'channels' && request.kind !== 'douyin') {
      throw new Error('任务类型无效')
    }
    let url = typeof request.url === 'string' ? request.url.trim() : ''
    if (!url) {
      throw new Error('URL 不能为空')
    }
    if (request.kind === 'channels') {
      if (request.channelsResolver !== undefined &&
          request.channelsResolver !== 'yuanbao' && request.channelsResolver !== 'mtotech') {
        throw new Error('无效的视频号解析方式')
      }
      const id = parseChannelsShare(url)
      if (!id) {
        throw new Error('无效的视频号分享链接')
      }
      url = channelsShareUrl(id)
    }
    if (request.kind === 'douyin') {
      const target = parseDouyinShare(url)
      if (!target || target.kind === 'unsupported') {
        throw new Error('仅支持抖音视频分享链接')
      }
      url = target.kind === 'video' ? douyinVideoUrl(target.awemeId) : target.shortUrl
    }
    if (
      request.kind === 'tweet' &&
      request.twitterResolver !== undefined &&
      request.twitterResolver !== 'syndication' &&
      request.twitterResolver !== 'fxtwitter'
    ) {
      throw new Error('无效的推文解析方式')
    }

    const now = Date.now()
    const taskId = randomUUID()
    const token = new AbortController()
    const record: TaskRecord = {
      snapshot: {
        taskId,
        kind: request.kind,
        sourceUrl: url,
        status: 'inspecting',
        message: INSPECTING_MESSAGE[request.kind],
        percent: 0,
        bytesDownloaded: 0,
        hasResult: false,
        createdAt: now,
        updatedAt: now,
        canPause: false,
        canResume: false,
        canCancel: true,
        canRetry: false
      },
      request: { ...request, url },
      token,
      everDownloaded: false
    }
    this.records.set(taskId, record)
    this.order.push(taskId)
    this.publish(record)
    void this.runInspect(record, token)
    return structuredClone(record.snapshot)
  }

  list(): TaskSnapshot[] {
    return this.order
      .map((taskId) => this.records.get(taskId))
      .filter((record): record is TaskRecord => record !== undefined)
      .map((record) => structuredClone(record.snapshot))
  }

  getResult(taskId: string): TaskResult {
    const record = this.require(taskId)
    if (!record.snapshot.hasResult || !record.result) {
      throw new Error('任务尚未解析完成')
    }
    return structuredClone(record.result)
  }

  async pause(taskId: string): Promise<TaskSnapshot> {
    const record = this.require(taskId)
    if (!record.snapshot.canPause) {
      return structuredClone(record.snapshot)
    }
    if (record.hlsEngine) {
      this.handleHlsSnapshot(record, await record.hlsEngine.pause())
    } else if (record.directEngine) {
      this.handleDirectSnapshot(record, await record.directEngine.pause())
    }
    return structuredClone(record.snapshot)
  }

  async resume(taskId: string): Promise<TaskSnapshot> {
    const record = this.require(taskId)
    if (!record.snapshot.canResume) {
      return structuredClone(record.snapshot)
    }
    if (record.hlsEngine) {
      this.handleHlsSnapshot(record, await record.hlsEngine.resume())
    } else if (record.directEngine) {
      this.handleDirectSnapshot(record, await record.directEngine.resume())
    }
    return structuredClone(record.snapshot)
  }

  async cancel(taskId: string): Promise<TaskSnapshot> {
    const record = this.require(taskId)
    if (record.token) {
      record.token.abort()
      this.updateSnapshot(record, (snapshot) => ({
        ...snapshot,
        status: 'cancelled',
        message: '已取消',
        error: undefined,
        updatedAt: Date.now(),
        canPause: false,
        canResume: false,
        canCancel: false,
        canRetry: false
      }))
      return structuredClone(record.snapshot)
    }
    if (record.hlsEngine) {
      this.handleHlsSnapshot(record, await record.hlsEngine.cancel())
      return structuredClone(record.snapshot)
    }
    if (record.directEngine) {
      this.handleDirectSnapshot(record, await record.directEngine.cancel())
      return structuredClone(record.snapshot)
    }
    return structuredClone(record.snapshot)
  }

  async retry(taskId: string): Promise<TaskSnapshot> {
    const record = this.require(taskId)
    if (record.snapshot.status !== 'failed') {
      return structuredClone(record.snapshot)
    }

    if (record.everDownloaded && record.hlsEngine) {
      this.handleHlsSnapshot(record, await record.hlsEngine.retry())
      return structuredClone(record.snapshot)
    }
    if (record.directEngine && (record.everDownloaded || record.request.kind === 'channels' || record.request.kind === 'douyin')) {
      this.handleDirectSnapshot(record, await record.directEngine.retry())
      return structuredClone(record.snapshot)
    }

    this.releasePreparation(record)
    const token = new AbortController()
    record.token = token
    record.everDownloaded = false
    this.updateSnapshot(record, (snapshot) => ({
      ...snapshot,
      status: 'inspecting',
      message: INSPECTING_MESSAGE[record.request.kind],
      percent: 0,
      bytesDownloaded: 0,
      totalBytes: undefined,
      speedBytesPerSecond: undefined,
      totalSegments: undefined,
      completedSegments: undefined,
      failedSegments: undefined,
      outputPath: undefined,
      error: undefined,
      hasResult: false,
      updatedAt: Date.now(),
      canPause: false,
      canResume: false,
      canCancel: true,
      canRetry: false
    }))
    void this.runInspect(record, token)
    return structuredClone(record.snapshot)
  }

  remove(taskId: string): void {
    const record = this.require(taskId)
    if (!isTerminal(record.snapshot.status)) {
      throw new Error('只能移除已结束的任务')
    }
    if (record.claimedPath) {
      this.claims.release(record.claimedPath)
      record.claimedPath = undefined
    }
    if (record.sessionId) {
      this.deps.removeSession(record.sessionId)
      record.sessionId = undefined
    }
    this.records.delete(taskId)
    const index = this.order.indexOf(taskId)
    if (index >= 0) {
      this.order.splice(index, 1)
    }
    this.deps.emit({ type: 'removed', taskId })
  }

  activeCount(): number {
    let count = 0
    for (const record of this.records.values()) {
      if (!isTerminal(record.snapshot.status)) {
        count += 1
      }
    }
    return count
  }

  async cancelAllForQuit(): Promise<void> {
    const active: TaskRecord[] = []
    for (const record of this.records.values()) {
      if (!isTerminal(record.snapshot.status)) {
        active.push(record)
      }
    }
    await Promise.allSettled(
      active.map((record) => this.cancel(record.snapshot.taskId))
    )
  }

  private async runInspect(
    record: TaskRecord,
    token: AbortController
  ): Promise<void> {
    try {
      if (record.request.kind === 'hls') {
        await this.processHls(record, token)
      } else if (record.request.kind === 'channels') {
        await this.processChannels(record, token)
      } else if (record.request.kind === 'douyin') {
        await this.processDouyin(record, token)
      } else {
        await this.processTweet(record, token)
      }
    } catch (error) {
      if (this.isAborted(record, token)) {
        this.cleanupCancelledPreparation(record)
        return
      }
      const message =
        record.snapshot.status === 'inspecting' ? '解析失败' : '准备下载失败'
      this.failBeforeEngine(record, message, toErrorMessage(error))
    }
  }

  private async processHls(
    record: TaskRecord,
    token: AbortController
  ): Promise<void> {
    const inspection = await this.deps.inspectHls({
      url: record.request.url,
      headers: record.request.headers ?? {},
      networkMode: record.request.networkMode
    })
    if (this.isAborted(record, token)) {
      this.cleanupCancelledPreparation(record)
      return
    }

    const ffmpegAvailable = await this.deps.isFfmpegAvailable()
    if (this.isAborted(record, token)) {
      this.cleanupCancelledPreparation(record)
      return
    }
    if (!ffmpegAvailable) {
      this.failBeforeEngine(
        record,
        '缺少 ffmpeg',
        '需要 ffmpeg 才能导出 MP4，请检查设置中的 ffmpeg 状态'
      )
      return
    }

    const { session, summary } = inspection
    this.deps.registerSession(session)
    record.sessionId = session.id
    record.result = { kind: 'hls', result: summary }

    this.updateSnapshot(record, (snapshot) => ({
      ...snapshot,
      status: 'preparing',
      message: '准备下载',
      percent: 0,
      bytesDownloaded: 0,
      hasResult: true,
      error: undefined,
      updatedAt: Date.now(),
      canPause: false,
      canResume: false,
      canCancel: true,
      canRetry: false
    }))

    const directory = await this.deps.resolveDownloadDir()
    if (this.isAborted(record, token)) {
      this.cleanupCancelledPreparation(record)
      return
    }
    const outputPath = this.claims.claim(
      directory,
      suggestedHlsFileName(summary)
    )
    record.claimedPath = outputPath
    this.updateSnapshot(record, (snapshot) => ({
      ...snapshot,
      outputPath,
      updatedAt: Date.now()
    }))
    if (this.isAborted(record, token)) {
      this.cleanupCancelledPreparation(record)
      return
    }

    const concurrency = clampConcurrency(this.deps.getSettings().concurrency)
    const engine = this.deps.createHlsJob(
      session,
      {
        sessionId: session.id,
        outputPath,
        concurrency,
        transcodeMode: 'remux'
      },
      (event) => this.handleHlsEvent(record, event)
    )
    record.hlsEngine = engine
    this.startEngine(record, () => engine.start())
  }

  private async processTweet(
    record: TaskRecord,
    token: AbortController
  ): Promise<void> {
    const tweet = await this.deps.inspectTweet({
      url: record.request.url,
      networkMode: record.request.networkMode,
      resolver: record.request.twitterResolver
    })
    if (this.isAborted(record, token)) {
      this.cleanupCancelledPreparation(record)
      return
    }

    const pick: TweetDownloadPick | null = pickTweetDownload(tweet)
    if (!pick) {
      this.failBeforeEngine(
        record,
        '推文没有可下载的视频',
        '推文不包含可下载的 MP4 视频'
      )
      return
    }

    await this.prepareDirectDownload(
      record, token, { kind: 'tweet', result: tweet }, suggestedTweetFileName(tweet, pick),
      { variantUrl: pick.variant.url, userAgent: TWITTER_USER_AGENT }
    )
  }

  private async processChannels(record: TaskRecord, token: AbortController): Promise<void> {
    const id = parseChannelsShare(record.request.url)
    if (!id) {
      throw new Error('无效的视频号分享链接')
    }
    const { channelsResolver, networkMode } = record.request
    const inspect = (signal: AbortSignal) => this.deps.inspectChannels(id, networkMode, signal, channelsResolver)
    const { videoUrl, title, author } = await inspect(token.signal)
    if (this.isAborted(record, token)) {
      this.cleanupCancelledPreparation(record)
      return
    }
    const fileName = `视频号_${id}.mp4`
    await this.prepareDirectDownload(record, token, { kind: 'channels', result: { title, author } }, fileName, {
      variantUrl: videoUrl,
      userAgent: CHANNELS_USER_AGENT,
      referer: CHANNELS_REFERER,
      redirect: channelsResolver === 'mtotech' ? 'error' : undefined,
      verifyMp4: true,
      refreshUrl: async (signal) => (await inspect(signal)).videoUrl
    })
  }

  private async processDouyin(record: TaskRecord, token: AbortController): Promise<void> {
    const networkMode = record.request.networkMode
    const inspect = (signal: AbortSignal) => this.deps.inspectDouyin(record.request.url, networkMode, signal)
    const { awemeId, videoUrl, title, author } = await inspect(token.signal)
    if (this.isAborted(record, token)) {
      this.cleanupCancelledPreparation(record)
      return
    }
    const fileName = `抖音_${awemeId}.mp4`
    await this.prepareDirectDownload(record, token, { kind: 'douyin', result: { title, author } }, fileName, {
      variantUrl: videoUrl,
      userAgent: DOUYIN_USER_AGENT,
      verifyMp4: true,
      refreshUrl: async (signal) => (await inspect(signal)).videoUrl
    })
  }

  private async prepareDirectDownload(
    record: TaskRecord,
    token: AbortController,
    result: TaskResult,
    fileName: string,
    request: Omit<DirectDownloadRequest, 'outputPath' | 'networkMode'>
  ): Promise<void> {
    record.result = result
    this.updateSnapshot(record, (snapshot) => ({
      ...snapshot,
      status: 'preparing',
      message: '准备下载',
      percent: 0,
      bytesDownloaded: 0,
      hasResult: true,
      error: undefined,
      updatedAt: Date.now(),
      canPause: false,
      canResume: false,
      canCancel: true,
      canRetry: false
    }))

    const directory = await this.deps.resolveDownloadDir()
    if (this.isAborted(record, token)) {
      this.cleanupCancelledPreparation(record)
      return
    }
    const outputPath = this.claims.claim(directory, fileName)
    record.claimedPath = outputPath
    this.updateSnapshot(record, (snapshot) => ({
      ...snapshot,
      outputPath,
      updatedAt: Date.now()
    }))
    if (this.isAborted(record, token)) {
      this.cleanupCancelledPreparation(record)
      return
    }

    const engine = this.deps.createDirectJob(
      {
        ...request,
        outputPath,
        networkMode: record.request.networkMode
      },
      (event) => this.handleDirectEvent(record, event)
    )
    record.directEngine = engine
    this.startEngine(record, () => engine.start())
  }

  private startEngine(
    record: TaskRecord,
    start: () => Promise<DownloadSnapshot | DirectDownloadSnapshot>
  ): void {
    record.token = undefined

    const handleSnapshot = (
      snapshot: DownloadSnapshot | DirectDownloadSnapshot
    ): void => {
      if (record.hlsEngine) {
        this.handleHlsSnapshot(record, snapshot as DownloadSnapshot)
      } else {
        this.handleDirectSnapshot(record, snapshot as DirectDownloadSnapshot)
      }
    }

    let startPromise: Promise<DownloadSnapshot | DirectDownloadSnapshot>
    try {
      startPromise = start()
    } catch (error) {
      this.handleEngineStartFailure(record, error)
      return
    }
    void startPromise.then(handleSnapshot, (error) => {
      this.handleEngineStartFailure(record, error)
    })
  }

  private handleEngineStartFailure(record: TaskRecord, error: unknown): void {
    if (this.isGone(record) || isTerminal(record.snapshot.status)) {
      return
    }
    this.updateSnapshot(record, (snapshot) => ({
      ...snapshot,
      status: 'failed',
      message: '下载失败',
      error: toErrorMessage(error),
      updatedAt: Date.now(),
      canPause: false,
      canResume: false,
      canCancel: false,
      canRetry: true
    }))
  }

  private handleHlsEvent(record: TaskRecord, event: DownloadEvent): void {
    if (event.type === 'segment') {
      if (this.isGone(record)) {
        return
      }
      this.deps.emit({
        type: 'segment',
        taskId: record.snapshot.taskId,
        segment: event.segment
      })
      return
    }
    this.handleHlsSnapshot(record, event.snapshot)
  }

  private handleHlsSnapshot(
    record: TaskRecord,
    snapshot: DownloadSnapshot
  ): void {
    if (this.isGone(record)) {
      return
    }
    this.markDownloaded(record, snapshot.status)
    record.snapshot = mapEngineSnapshot(this.baseOf(record), snapshot)
    this.publish(record)
  }

  private handleDirectEvent(record: TaskRecord, event: DirectDownloadEvent): void {
    if (event.type !== 'snapshot') {
      return
    }
    this.handleDirectSnapshot(record, event.snapshot)
  }

  private handleDirectSnapshot(
    record: TaskRecord,
    snapshot: DirectDownloadSnapshot
  ): void {
    if (this.isGone(record)) {
      return
    }
    this.markDownloaded(record, snapshot.status)
    record.snapshot = mapEngineSnapshot(this.baseOf(record), snapshot)
    this.publish(record)
  }

  private markDownloaded(
    record: TaskRecord,
    status: TaskStatus | DownloadStatus
  ): void {
    if (
      status === 'downloading' ||
      status === 'paused' ||
      status === 'finalizing' ||
      status === 'completed'
    ) {
      record.everDownloaded = true
    }
  }

  private failBeforeEngine(
    record: TaskRecord,
    message: string,
    error: string
  ): void {
    this.releasePreparation(record)
    record.token = undefined
    if (this.isGone(record)) {
      return
    }
    this.updateSnapshot(record, (snapshot) => ({
      ...snapshot,
      status: 'failed',
      message,
      error,
      percent: 0,
      bytesDownloaded: 0,
      totalBytes: undefined,
      speedBytesPerSecond: undefined,
      totalSegments: undefined,
      completedSegments: undefined,
      failedSegments: undefined,
      outputPath: undefined,
      hasResult: false,
      updatedAt: Date.now(),
      canPause: false,
      canResume: false,
      canCancel: false,
      canRetry: true
    }))
  }

  private cleanupCancelledPreparation(record: TaskRecord): void {
    record.token = undefined
    this.releasePreparation(record)
    if (this.isGone(record)) {
      return
    }
    this.updateSnapshot(record, (snapshot) => ({
      ...snapshot,
      message: '已取消',
      outputPath: undefined,
      hasResult: false,
      updatedAt: Date.now(),
      canPause: false,
      canResume: false,
      canCancel: false,
      canRetry: false
    }))
  }

  private releasePreparation(record: TaskRecord): void {
    if (record.claimedPath) {
      this.claims.release(record.claimedPath)
      record.claimedPath = undefined
    }
    if (record.sessionId) {
      this.deps.removeSession(record.sessionId)
      record.sessionId = undefined
    }
    record.result = undefined
    record.hlsEngine = undefined
    record.directEngine = undefined
    record.everDownloaded = false
  }

  private isAborted(record: TaskRecord, token: AbortController): boolean {
    return token.signal.aborted || this.isGone(record)
  }

  private isGone(record: TaskRecord): boolean {
    return this.records.get(record.snapshot.taskId) !== record
  }

  private require(taskId: string): TaskRecord {
    const record = this.records.get(taskId)
    if (!record) {
      throw new Error('任务不存在')
    }
    return record
  }

  private baseOf(record: TaskRecord): TaskSnapshotBase {
    return {
      taskId: record.snapshot.taskId,
      kind: record.snapshot.kind,
      sourceUrl: record.snapshot.sourceUrl,
      createdAt: record.snapshot.createdAt
    }
  }

  private updateSnapshot(
    record: TaskRecord,
    update: (snapshot: TaskSnapshot) => TaskSnapshot
  ): void {
    if (this.isGone(record)) {
      return
    }
    record.snapshot = update(record.snapshot)
    this.publish(record)
  }

  private publish(record: TaskRecord): void {
    this.deps.emit({
      type: 'snapshot',
      taskId: record.snapshot.taskId,
      snapshot: structuredClone(record.snapshot)
    })
  }
}

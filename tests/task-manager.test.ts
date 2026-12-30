import { afterEach, describe, expect, it, vi } from 'vitest'
import type {
  AppSettings,
  DownloadEvent,
  DownloadSegmentState,
  DownloadSnapshot,
  InspectRequest,
  InspectResult,
  StartDownloadRequest
} from '@shared/types'
import type {
  InspectTweetRequest,
  TwitterTweetResult
} from '@shared/twitter'
import type {
  DirectDownloadRequest,
  DirectDownloadEvent,
  DirectDownloadSnapshot
} from '../src/main/download/direct'
import { DEFAULT_SETTINGS } from '@shared/settings'
import type { TaskEvent, TaskSnapshot } from '@shared/tasks'
import type { InspectionSession } from '../src/main/hls/session'
import {
  TaskManager,
  type HlsInspection,
  type HlsJobEngine,
  type TaskManagerDeps,
  type DirectJobEngine
} from '../src/main/tasks/manager'

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

async function flush(): Promise<void> {
  for (let index = 0; index < 4; index += 1) {
    await Promise.resolve()
  }
  await new Promise((resolve) => setTimeout(resolve, 0))
}

function hlsInspection(
  sessionId = 'session-1',
  title = 'Demo Video'
): HlsInspection {
  const session = { id: sessionId } as InspectionSession
  const summary = {
    sessionId,
    inputUrl: 'https://cdn.example.com/master.m3u8',
    finalUrl: 'https://cdn.example.com/master.m3u8',
    title,
    duration: 100,
    variants: [{ id: 'v1', height: 720 }],
    selectedVariantId: 'v1',
    audioRenditions: [],
    selectedAudioId: null,
    segments: [],
    audioSegments: [],
    keys: [],
    warnings: [],
    segmentCount: 2,
    audioSegmentCount: 0,
    container: 'mp4',
    encrypted: false,
    isMaster: true,
    hasEndList: true
  } as unknown as InspectResult
  return { session, summary }
}

function tweetResult(
  overrides: Partial<TwitterTweetResult> = {}
): TwitterTweetResult {
  return {
    tweetId: '12345',
    inputUrl: 'https://x.com/alice/status/12345',
    text: 'hello',
    author: { name: 'Alice', screenName: 'alice' },
    media: [
      {
        id: 'm1',
        kind: 'video',
        variants: [
          {
            url: 'https://video.twimg.com/720.mp4',
            contentType: 'video/mp4',
            height: 720
          }
        ]
      }
    ],
    warnings: [],
    ...overrides
  }
}

function hlsEngineSnapshot(
  overrides: Partial<DownloadSnapshot> = {}
): DownloadSnapshot {
  return {
    jobId: 'job-hls',
    status: 'downloading',
    message: '下载中',
    totalSegments: 4,
    completedSegments: 1,
    failedSegments: 0,
    bytesDownloaded: 2048,
    speedBytesPerSecond: 512,
    percent: 25,
    updatedAt: Date.now(),
    canPause: true,
    canResume: false,
    canCancel: true,
    canRetry: false,
    ...overrides
  }
}

function directEngineSnapshot(
  overrides: Partial<DirectDownloadSnapshot> = {}
): DirectDownloadSnapshot {
  return {
    jobId: 'job-tweet',
    status: 'downloading',
    message: '下载中',
    bytesDownloaded: 1024,
    totalBytes: 4096,
    speedBytesPerSecond: 256,
    percent: 25,
    updatedAt: Date.now(),
    canPause: true,
    canResume: false,
    canCancel: true,
    canRetry: false,
    ...overrides
  }
}

class FakeHlsEngine implements HlsJobEngine {
  startCalls = 0
  pauseCalls = 0
  resumeCalls = 0
  cancelCalls = 0
  retryCalls = 0
  cancelGate: Promise<void> | null = null
  snapshot: DownloadSnapshot

  constructor(
    readonly session: InspectionSession,
    readonly request: StartDownloadRequest,
    private readonly emitEvent: (event: DownloadEvent) => void
  ) {
    this.snapshot = hlsEngineSnapshot({ outputPath: request.outputPath })
  }

  getSnapshot(): DownloadSnapshot {
    return this.snapshot
  }

  async start(): Promise<DownloadSnapshot> {
    this.startCalls += 1
    this.snapshot = hlsEngineSnapshot({
      outputPath: this.request.outputPath
    })
    return this.snapshot
  }

  async pause(): Promise<DownloadSnapshot> {
    this.pauseCalls += 1
    this.snapshot = {
      ...this.snapshot,
      status: 'paused',
      message: '已暂停',
      canPause: false,
      canResume: true,
      updatedAt: Date.now()
    }
    return this.snapshot
  }

  async resume(): Promise<DownloadSnapshot> {
    this.resumeCalls += 1
    this.snapshot = {
      ...this.snapshot,
      status: 'downloading',
      message: '下载中',
      canPause: true,
      canResume: false,
      updatedAt: Date.now()
    }
    return this.snapshot
  }

  async cancel(): Promise<DownloadSnapshot> {
    this.cancelCalls += 1
    if (this.cancelGate) {
      await this.cancelGate
    }
    this.snapshot = {
      ...this.snapshot,
      status: 'cancelled',
      message: '已取消',
      canPause: false,
      canResume: false,
      canCancel: false,
      canRetry: false,
      updatedAt: Date.now()
    }
    return this.snapshot
  }

  async retry(): Promise<DownloadSnapshot> {
    this.retryCalls += 1
    this.snapshot = hlsEngineSnapshot({
      percent: 10,
      completedSegments: 0,
      outputPath: this.request.outputPath
    })
    return this.snapshot
  }

  isActive(): boolean {
    return ['preparing', 'downloading', 'paused', 'finalizing'].includes(
      this.snapshot.status
    )
  }

  emitSnapshot(patch: Partial<DownloadSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...patch, updatedAt: Date.now() }
    this.emitEvent({ type: 'snapshot', snapshot: this.snapshot })
  }

  emitSegment(segment: DownloadSegmentState): void {
    this.emitEvent({ type: 'segment', segment })
  }
}

class FakeTweetEngine implements DirectJobEngine {
  startCalls = 0
  pauseCalls = 0
  resumeCalls = 0
  cancelCalls = 0
  retryCalls = 0
  snapshot: DirectDownloadSnapshot

  constructor(
    readonly request: DirectDownloadRequest,
    private readonly onEvent: (event: DirectDownloadEvent) => void
  ) {
    this.snapshot = directEngineSnapshot({ outputPath: request.outputPath })
  }

  getSnapshot(): DirectDownloadSnapshot {
    return this.snapshot
  }

  async start(): Promise<DirectDownloadSnapshot> {
    this.startCalls += 1
    this.snapshot = directEngineSnapshot({
      outputPath: this.request.outputPath
    })
    return this.snapshot
  }

  async pause(): Promise<DirectDownloadSnapshot> {
    this.pauseCalls += 1
    this.snapshot = {
      ...this.snapshot,
      status: 'paused',
      canPause: false,
      canResume: true,
      updatedAt: Date.now()
    }
    return this.snapshot
  }

  async resume(): Promise<DirectDownloadSnapshot> {
    this.resumeCalls += 1
    this.snapshot = {
      ...this.snapshot,
      status: 'downloading',
      canPause: true,
      canResume: false,
      updatedAt: Date.now()
    }
    return this.snapshot
  }

  async cancel(): Promise<DirectDownloadSnapshot> {
    this.cancelCalls += 1
    this.snapshot = {
      ...this.snapshot,
      status: 'cancelled',
      message: '已取消',
      canPause: false,
      canResume: false,
      canCancel: false,
      canRetry: false,
      updatedAt: Date.now()
    }
    return this.snapshot
  }

  async retry(): Promise<DirectDownloadSnapshot> {
    this.retryCalls += 1
    this.snapshot = directEngineSnapshot({
      percent: 10,
      outputPath: this.request.outputPath
    })
    return this.snapshot
  }

  isActive(): boolean {
    return ['preparing', 'downloading', 'paused', 'finalizing'].includes(
      this.snapshot.status
    )
  }

  emitSnapshot(patch: Partial<DirectDownloadSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...patch, updatedAt: Date.now() }
    this.onEvent({ type: 'snapshot', snapshot: this.snapshot })
  }
}

interface HarnessOptions {
  hls?: (request: InspectRequest) => Promise<HlsInspection>
  tweet?: (request: InspectTweetRequest) => Promise<TwitterTweetResult>
  channels?: TaskManagerDeps['inspectChannels']
  douyin?: TaskManagerDeps['inspectDouyin']
  ffmpeg?: boolean
  settings?: Partial<AppSettings>
}

function createHarness(options: HarnessOptions = {}) {
  const events: TaskEvent[] = []
  const hlsEngines: FakeHlsEngine[] = []
  const directEngines: FakeTweetEngine[] = []
  const sessions: InspectionSession[] = []
  const removedSessions: string[] = []
  const hlsRequests: InspectRequest[] = []
  const tweetRequests: InspectTweetRequest[] = []
  const settings: AppSettings = {
    ...DEFAULT_SETTINGS,
    ...options.settings
  }
  let ffmpeg = options.ffmpeg ?? true

  const deps: TaskManagerDeps = {
    emit: (event) => {
      events.push(event)
    },
    inspectHls: (request) => {
      hlsRequests.push(request)
      return options.hls
        ? options.hls(request)
        : Promise.resolve(hlsInspection())
    },
    inspectTweet: (request) => {
      tweetRequests.push(request)
      return options.tweet
        ? options.tweet(request)
        : Promise.resolve(tweetResult())
    },
    registerSession: (session) => {
      sessions.push(session)
    },
    inspectChannels: options.channels ?? (() => Promise.reject(new Error('缺少测试数据'))),
    inspectDouyin: options.douyin ?? (() => Promise.reject(new Error('缺少测试数据'))),
    removeSession: (sessionId) => {
      removedSessions.push(sessionId)
    },
    getSettings: () => settings,
    resolveDownloadDir: () => Promise.resolve('/downloads'),
    isFfmpegAvailable: () => Promise.resolve(ffmpeg),
    createHlsJob: (session, request, emit) => {
      const engine = new FakeHlsEngine(session, request, emit)
      hlsEngines.push(engine)
      return engine
    },
    createDirectJob: (request, emit) => {
      const engine = new FakeTweetEngine(request, emit)
      directEngines.push(engine)
      return engine
    }
  }

  return {
    manager: new TaskManager(deps),
    events,
    hlsEngines,
    directEngines,
    sessions,
    removedSessions,
    hlsRequests,
    tweetRequests,
    settings,
    setFfmpeg: (value: boolean) => {
      ffmpeg = value
    }
  }
}

function latestSnapshot(
  events: TaskEvent[],
  taskId: string
): TaskSnapshot {
  const matches = events.filter(
    (event): event is Extract<TaskEvent, { type: 'snapshot' }> =>
      event.type === 'snapshot' && event.taskId === taskId
  )
  expect(matches.length).toBeGreaterThan(0)
  return matches[matches.length - 1].snapshot
}

afterEach(() => {
  vi.useRealTimers()
})

describe('TaskManager', () => {
  it('creates a Channels download and keeps the signed URL in the main process', async () => {
    const videoUrl = 'https://finder.video.qq.com/stodownload?sig=fixture'
    const channels = vi.fn().mockResolvedValue({ videoUrl, title: '测试视频', author: '测试作者' })
    const h = createHarness({ channels })
    const task = h.manager.submit({ kind: 'channels', url: '分享：https://weixin.qq.com/sph/test_id?foo=bar' })
    await flush()

    expect(task.sourceUrl).toBe('https://weixin.qq.com/sph/test_id')
    expect(channels).toHaveBeenCalledWith('test_id', undefined, expect.any(AbortSignal), undefined)
    expect(h.directEngines[0].request).toMatchObject({
      variantUrl: videoUrl,
      outputPath: '/downloads/视频号_test_id.mp4',
      referer: 'https://channels.weixin.qq.com/'
    })
    expect(h.hlsRequests).toHaveLength(0)
    expect(h.tweetRequests).toHaveLength(0)
    expect(h.manager.getResult(task.taskId)).toEqual({ kind: 'channels', result: { title: '测试视频', author: '测试作者' } })
  })

  it('uses the selected third-party resolver for inspection and signed URL refresh', async () => {
    const videoUrl = 'https://finder.video.qq.com/fixture.mp4'
    const channels = vi.fn().mockResolvedValue({ videoUrl, title: '', author: '' })
    const h = createHarness({ channels })
    h.manager.submit({ kind: 'channels', url: 'https://weixin.qq.com/sph/test_id', channelsResolver: 'mtotech' })
    await flush()
    const download = h.directEngines[0].request
    expect(download.redirect).toBe('error')
    await expect(download.refreshUrl?.(new AbortController().signal)).resolves.toBe(videoUrl)
    expect(channels).toHaveBeenCalledTimes(2)
    for (const call of channels.mock.calls) {
      expect(call).toEqual(['test_id', undefined, expect.any(AbortSignal), 'mtotech'])
    }
  })
  it('creates a Douyin download from a share link and keeps the play URL in the main process', async () => {
    const awemeId = '7717680352180866358'
    const videoUrl = `https://www.douyin.com/aweme/v1/play/?video_id=fixture&ratio=default`
    const douyin = vi.fn().mockResolvedValue({ awemeId, videoUrl, title: '测试视频', author: '测试作者' })
    const h = createHarness({ douyin })
    const task = h.manager.submit({ kind: 'douyin', url: `分享：https://www.douyin.com/video/${awemeId}?foo=bar` })
    await flush()

    expect(task.sourceUrl).toBe(`https://www.douyin.com/video/${awemeId}`)
    expect(douyin).toHaveBeenCalledWith(`https://www.douyin.com/video/${awemeId}`, undefined, expect.any(AbortSignal))
    expect(h.directEngines[0].request).toMatchObject({
      variantUrl: videoUrl,
      outputPath: `/downloads/抖音_${awemeId}.mp4`,
      userAgent: expect.stringContaining('iPhone'),
      verifyMp4: true
    })
    expect(h.directEngines[0].request.referer).toBeUndefined()
    expect(h.hlsRequests).toHaveLength(0)
    expect(h.tweetRequests).toHaveLength(0)
    expect(h.manager.getResult(task.taskId)).toEqual({
      kind: 'douyin',
      result: { title: '测试视频', author: '测试作者' }
    })
  })

  it('keeps Douyin short links, refreshes the play URL and retries through the direct engine', async () => {
    const awemeId = '7717680352180866358'
    const oldUrl = 'https://www.douyin.com/aweme/v1/play/?video_id=old&ratio=default'
    const newUrl = 'https://www.douyin.com/aweme/v1/play/?video_id=new&ratio=default'
    const douyin = vi.fn()
      .mockResolvedValueOnce({ awemeId, videoUrl: oldUrl, title: '', author: '' })
      .mockResolvedValueOnce({ awemeId, videoUrl: newUrl, title: '', author: '' })
    const h = createHarness({ douyin })
    const task = h.manager.submit({ kind: 'douyin', url: '复制打开抖音 https://v.douyin.com/TLZTzXm2Gas/ 看看' })
    await flush()

    expect(task.sourceUrl).toBe('https://v.douyin.com/TLZTzXm2Gas/')
    const download = h.directEngines[0].request
    await expect(download.refreshUrl?.(new AbortController().signal)).resolves.toBe(newUrl)
    expect(douyin).toHaveBeenCalledTimes(2)
    expect(douyin).toHaveBeenLastCalledWith('https://v.douyin.com/TLZTzXm2Gas/', undefined, expect.any(AbortSignal))

    h.directEngines[0].emitSnapshot({ status: 'failed', message: '下载失败', error: '网络错误' })
    const retried = await h.manager.retry(task.taskId)
    expect(h.directEngines[0].retryCalls).toBe(1)
    expect(retried.outputPath).toBe(`/downloads/抖音_${awemeId}.mp4`)
  })

  it('rejects unsupported Douyin links before creating a task', () => {
    const h = createHarness()
    expect(() => h.manager.submit({ kind: 'douyin', url: 'https://www.douyin.com/user/MS4wLjABAAAA' }))
      .toThrow('仅支持抖音视频分享链接')
    expect(h.directEngines).toHaveLength(0)
  })
  it('returns an inspecting snapshot on submit and broadcasts it', async () => {
    const pending = deferred<HlsInspection>()
    const h = createHarness({ hls: () => pending.promise })

    const snapshot = h.manager.submit({
      kind: 'hls',
      url: '  https://cdn.example.com/a.m3u8  ',
      networkMode: 'system'
    })

    expect(snapshot.status).toBe('inspecting')
    expect(snapshot.sourceUrl).toBe('https://cdn.example.com/a.m3u8')
    expect(snapshot.hasResult).toBe(false)
    expect(snapshot.canCancel).toBe(true)
    expect(snapshot.canPause).toBe(false)
    expect(h.events[0]).toMatchObject({
      type: 'snapshot',
      taskId: snapshot.taskId
    })
    expect(h.manager.list().map((task) => task.taskId)).toEqual([
      snapshot.taskId
    ])
  })

  it('starts independent engines for two concurrent HLS tasks', async () => {
    const first = deferred<HlsInspection>()
    const second = deferred<HlsInspection>()
    let calls = 0
    const h = createHarness({
      hls: () => {
        calls += 1
        return calls === 1 ? first.promise : second.promise
      }
    })

    const a = h.manager.submit({
      kind: 'hls',
      url: 'https://cdn.example.com/a.m3u8'
    })
    const b = h.manager.submit({
      kind: 'hls',
      url: 'https://cdn.example.com/b.m3u8'
    })

    expect(h.manager.activeCount()).toBe(2)
    expect(a.taskId).not.toBe(b.taskId)

    first.resolve(hlsInspection('session-a', 'Alpha'))
    await flush()
    expect(h.hlsEngines).toHaveLength(1)
    expect(h.hlsEngines[0].request.sessionId).toBe('session-a')

    second.resolve(hlsInspection('session-b', 'Beta'))
    await flush()
    expect(h.hlsEngines).toHaveLength(2)
    expect(h.hlsEngines[1].request.sessionId).toBe('session-b')
    expect(latestSnapshot(h.events, a.taskId).status).toBe('downloading')
    expect(latestSnapshot(h.events, b.taskId).status).toBe('downloading')
  })

  it('creates the HLS engine with settings concurrency and remux output', async () => {
    const h = createHarness({ settings: { concurrency: 12 } })

    const task = h.manager.submit({
      kind: 'hls',
      url: 'https://cdn.example.com/video.m3u8'
    })
    await flush()

    expect(h.hlsEngines).toHaveLength(1)
    const engine = h.hlsEngines[0]
    expect(engine.request.concurrency).toBe(12)
    expect(engine.request.transcodeMode).toBe('remux')
    expect(engine.request.sessionId).toBe('session-1')
    expect(engine.request.outputPath.startsWith('/downloads/')).toBe(true)
    expect(engine.request.outputPath.endsWith('.mp4')).toBe(true)
    expect(h.sessions.map((session) => session.id)).toEqual(['session-1'])
    const snapshot = latestSnapshot(h.events, task.taskId)
    expect(snapshot.hasResult).toBe(true)
    expect(snapshot.status).toBe('downloading')
    expect(snapshot.outputPath).toBe(engine.request.outputPath)
  })

  it('runs a tweet task alongside an active HLS task using the first variant', async () => {
    const h = createHarness({
      tweet: () =>
        Promise.resolve(
          tweetResult({
            media: [
              { id: 'm1', kind: 'video', variants: [] },
              {
                id: 'm2',
                kind: 'video',
                variants: [
                  {
                    url: 'https://video.twimg.com/720.mp4',
                    contentType: 'video/mp4',
                    height: 720
                  }
                ]
              }
            ]
          })
        )
    })

    const hlsTask = h.manager.submit({
      kind: 'hls',
      url: 'https://cdn.example.com/video.m3u8'
    })
    await flush()
    const tweetTask = h.manager.submit({
      kind: 'tweet',
      url: 'https://x.com/alice/status/12345'
    })
    await flush()

    expect(h.hlsEngines).toHaveLength(1)
    expect(h.directEngines).toHaveLength(1)
    expect(h.directEngines[0].request.variantUrl).toBe(
      'https://video.twimg.com/720.mp4'
    )
    expect(h.directEngines[0].request.outputPath).toBe(
      '/downloads/alice_12345_720p_2.mp4'
    )
    expect(latestSnapshot(h.events, hlsTask.taskId).status).toBe('downloading')
    expect(latestSnapshot(h.events, tweetTask.taskId).status).toBe('downloading')
    expect(h.manager.activeCount()).toBe(2)
  })

  it('routes engine snapshot and segment events to the right task', async () => {
    const h = createHarness()
    const hlsTask = h.manager.submit({
      kind: 'hls',
      url: 'https://cdn.example.com/video.m3u8'
    })
    const tweetTask = h.manager.submit({
      kind: 'tweet',
      url: 'https://x.com/alice/status/12345'
    })
    await flush()

    h.hlsEngines[0].emitSegment({
      scope: 'video',
      index: 1,
      status: 'done',
      bytes: 100
    })
    h.hlsEngines[0].emitSnapshot({
      status: 'completed',
      message: '已完成',
      percent: 100,
      canPause: false,
      canCancel: false,
      canRetry: false
    })

    const segmentEvents = h.events.filter((event) => event.type === 'segment')
    expect(segmentEvents).toEqual([
      {
        type: 'segment',
        taskId: hlsTask.taskId,
        segment: { scope: 'video', index: 1, status: 'done', bytes: 100 }
      }
    ])
    const completed = latestSnapshot(h.events, hlsTask.taskId)
    expect(completed.status).toBe('completed')
    expect(completed.percent).toBe(100)
    expect(completed.totalSegments).toBe(4)
    expect(latestSnapshot(h.events, tweetTask.taskId).status).toBe('downloading')
  })

  it('forwards pause, resume, cancel and retry only to the target engine', async () => {
    const h = createHarness()
    const a = h.manager.submit({
      kind: 'hls',
      url: 'https://cdn.example.com/a.m3u8'
    })
    const b = h.manager.submit({
      kind: 'hls',
      url: 'https://cdn.example.com/b.m3u8'
    })
    await flush()
    const engineA = h.hlsEngines[0]
    const engineB = h.hlsEngines[1]

    await h.manager.pause(a.taskId)
    expect(engineA.pauseCalls).toBe(1)
    expect(engineB.pauseCalls).toBe(0)
    expect(latestSnapshot(h.events, a.taskId).status).toBe('paused')

    await h.manager.resume(a.taskId)
    expect(engineA.resumeCalls).toBe(1)
    expect(engineB.resumeCalls).toBe(0)
    expect(latestSnapshot(h.events, a.taskId).status).toBe('downloading')

    await h.manager.cancel(a.taskId)
    expect(engineA.cancelCalls).toBe(1)
    expect(engineB.cancelCalls).toBe(0)
    expect(latestSnapshot(h.events, a.taskId).status).toBe('cancelled')

    engineB.emitSnapshot({
      status: 'failed',
      message: '网络错误',
      error: 'boom',
      canPause: false,
      canResume: false,
      canCancel: false,
      canRetry: true
    })
    await h.manager.retry(b.taskId)
    expect(engineB.retryCalls).toBe(1)
    expect(engineA.retryCalls).toBe(0)
    expect(h.hlsRequests).toHaveLength(2)
  })

  it('cancels an inspecting task without registering its session or engine', async () => {
    const pending = deferred<HlsInspection>()
    const h = createHarness({ hls: () => pending.promise })

    const task = h.manager.submit({
      kind: 'hls',
      url: 'https://cdn.example.com/slow.m3u8'
    })
    const cancelled = await h.manager.cancel(task.taskId)
    expect(cancelled.status).toBe('cancelled')
    expect(cancelled.canCancel).toBe(false)

    pending.resolve(hlsInspection('session-late'))
    await flush()

    expect(h.sessions).toEqual([])
    expect(h.hlsEngines).toEqual([])
    expect(latestSnapshot(h.events, task.taskId).status).toBe('cancelled')
  })

  it('retries an inspection failure with the same task id', async () => {
    let calls = 0
    const h = createHarness({
      hls: () => {
        calls += 1
        if (calls === 1) {
          return Promise.reject(new Error('清单解析失败'))
        }
        return Promise.resolve(hlsInspection('session-retry', 'Retry'))
      }
    })

    const task = h.manager.submit({
      kind: 'hls',
      url: 'https://cdn.example.com/video.m3u8'
    })
    await flush()

    const failed = latestSnapshot(h.events, task.taskId)
    expect(failed.status).toBe('failed')
    expect(failed.message).toBe('解析失败')
    expect(failed.error).toBe('清单解析失败')
    expect(failed.canRetry).toBe(true)
    expect(failed.hasResult).toBe(false)

    const retried = await h.manager.retry(task.taskId)
    expect(retried.taskId).toBe(task.taskId)
    expect(retried.status).toBe('inspecting')
    await flush()

    expect(h.hlsRequests).toHaveLength(2)
    expect(h.hlsEngines).toHaveLength(1)
    expect(latestSnapshot(h.events, task.taskId).status).toBe('downloading')
  })

  it('retries a failed download through the engine without re-inspecting', async () => {
    const h = createHarness()
    const task = h.manager.submit({
      kind: 'hls',
      url: 'https://cdn.example.com/video.m3u8'
    })
    await flush()
    const engine = h.hlsEngines[0]

    engine.emitSnapshot({
      status: 'failed',
      message: '下载失败',
      error: 'timeout',
      percent: 25,
      canPause: false,
      canResume: false,
      canCancel: false,
      canRetry: true
    })
    expect(latestSnapshot(h.events, task.taskId).status).toBe('failed')

    await h.manager.retry(task.taskId)
    expect(engine.retryCalls).toBe(1)
    expect(h.hlsRequests).toHaveLength(1)
    expect(latestSnapshot(h.events, task.taskId).status).toBe('downloading')
  })

  it('fails HLS preparation when ffmpeg is unavailable and retries inspection', async () => {
    const h = createHarness({ ffmpeg: false })
    const task = h.manager.submit({
      kind: 'hls',
      url: 'https://cdn.example.com/video.m3u8'
    })
    await flush()

    const failed = latestSnapshot(h.events, task.taskId)
    expect(failed.status).toBe('failed')
    expect(failed.message).toBe('缺少 ffmpeg')
    expect(failed.error).toContain('需要 ffmpeg')
    expect(failed.canRetry).toBe(true)
    expect(failed.hasResult).toBe(false)
    expect(h.hlsEngines).toEqual([])
    expect(h.sessions).toEqual([])

    h.setFfmpeg(true)
    await h.manager.retry(task.taskId)
    await flush()
    expect(h.hlsRequests).toHaveLength(2)
    expect(h.hlsEngines).toHaveLength(1)
    expect(h.sessions.map((session) => session.id)).toEqual(['session-1'])
  })

  it('fails a tweet without downloadable variants', async () => {
    const h = createHarness({
      tweet: () =>
        Promise.resolve(
          tweetResult({
            media: [{ id: 'm1', kind: 'video', variants: [] }]
          })
        )
    })

    const task = h.manager.submit({
      kind: 'tweet',
      url: 'https://x.com/alice/status/12345'
    })
    await flush()

    const failed = latestSnapshot(h.events, task.taskId)
    expect(failed.status).toBe('failed')
    expect(failed.message).toBe('推文没有可下载的视频')
    expect(failed.error).toBe('推文不包含可下载的 MP4 视频')
    expect(failed.canRetry).toBe(true)
    expect(h.directEngines).toEqual([])
    expect(h.manager.activeCount()).toBe(0)
  })

  it('reserves distinct output paths for conflicting names and reuses released names', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-01-02T03:04:05Z'))
    const h = createHarness()

    const first = h.manager.submit({
      kind: 'hls',
      url: 'https://cdn.example.com/a.m3u8'
    })
    await flush()
    const second = h.manager.submit({
      kind: 'hls',
      url: 'https://cdn.example.com/b.m3u8'
    })
    await flush()

    const original = h.hlsEngines[0].request.outputPath
    expect(h.hlsEngines[1].request.outputPath).toBe(
      original.replace(/\.mp4$/, ' (1).mp4')
    )

    h.hlsEngines[0].emitSnapshot({
      status: 'completed',
      message: '已完成',
      percent: 100,
      canPause: false,
      canCancel: false,
      canRetry: false
    })
    h.manager.remove(first.taskId)

    h.manager.submit({
      kind: 'hls',
      url: 'https://cdn.example.com/c.m3u8'
    })
    await flush()
    expect(h.hlsEngines[2].request.outputPath).toBe(original)
    expect(second.taskId).not.toBe(first.taskId)
  })

  it('rejects removing active tasks and releases session on terminal removal', async () => {
    const h = createHarness()
    const task = h.manager.submit({
      kind: 'hls',
      url: 'https://cdn.example.com/video.m3u8'
    })
    await flush()

    expect(() => h.manager.remove(task.taskId)).toThrow(
      '只能移除已结束的任务'
    )

    h.hlsEngines[0].emitSnapshot({
      status: 'completed',
      message: '已完成',
      percent: 100,
      canPause: false,
      canCancel: false,
      canRetry: false
    })
    h.manager.remove(task.taskId)

    expect(h.events).toContainEqual({ type: 'removed', taskId: task.taskId })
    expect(h.removedSessions).toEqual(['session-1'])
    expect(h.manager.list()).toEqual([])
  })

  it('throws before inspection completes and returns per-task results', async () => {
    const first = deferred<HlsInspection>()
    const second = deferred<HlsInspection>()
    let calls = 0
    const h = createHarness({
      hls: () => {
        calls += 1
        return calls === 1 ? first.promise : second.promise
      }
    })

    const a = h.manager.submit({
      kind: 'hls',
      url: 'https://cdn.example.com/a.m3u8'
    })
    const b = h.manager.submit({
      kind: 'hls',
      url: 'https://cdn.example.com/b.m3u8'
    })
    expect(() => h.manager.getResult(a.taskId)).toThrow('任务尚未解析完成')

    first.resolve(hlsInspection('session-a', 'Alpha'))
    second.resolve(hlsInspection('session-b', 'Beta'))
    await flush()

    expect(h.manager.getResult(a.taskId)).toMatchObject({
      kind: 'hls',
      result: { sessionId: 'session-a', title: 'Alpha' }
    })
    expect(h.manager.getResult(b.taskId)).toMatchObject({
      kind: 'hls',
      result: { sessionId: 'session-b', title: 'Beta' }
    })
  })

  it('counts active tasks and cancels all active engines on quit', async () => {
    const pending = deferred<HlsInspection>()
    const h = createHarness({
      hls: (request) =>
        request.url.includes('slow')
          ? pending.promise
          : Promise.resolve(hlsInspection('session-fast', 'Fast'))
    })

    const inspecting = h.manager.submit({
      kind: 'hls',
      url: 'https://cdn.example.com/slow.m3u8'
    })
    const running = h.manager.submit({
      kind: 'hls',
      url: 'https://cdn.example.com/fast.m3u8'
    })
    await flush()

    expect(h.manager.activeCount()).toBe(2)
    expect(latestSnapshot(h.events, running.taskId).status).toBe('downloading')

    const gate = deferred<void>()
    h.hlsEngines[0].cancelGate = gate.promise
    let settled = false
    const quitting = h.manager.cancelAllForQuit().then(() => {
      settled = true
    })
    await flush()

    expect(latestSnapshot(h.events, inspecting.taskId).status).toBe(
      'cancelled'
    )
    expect(latestSnapshot(h.events, running.taskId).status).toBe('downloading')
    expect(settled).toBe(false)

    gate.resolve()
    await quitting

    expect(h.hlsEngines[0].cancelCalls).toBe(1)
    expect(latestSnapshot(h.events, running.taskId).status).toBe('cancelled')
    expect(h.manager.activeCount()).toBe(0)

    pending.resolve(hlsInspection('session-late'))
    await flush()
    expect(h.sessions.map((session) => session.id)).toEqual(['session-fast'])
    expect(h.hlsEngines).toHaveLength(1)
  })
})

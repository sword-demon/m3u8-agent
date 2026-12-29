import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type {
  DownloadSnapshot,
  InspectResult,
  VariantInfo
} from '../src/shared/types'
import type {
  TwitterMedia,
  TwitterTweetResult,
  TwitterVideoVariant
} from '../src/shared/twitter'
import type { DirectDownloadSnapshot } from '../src/main/download/direct'
import type { TaskSnapshot } from '../src/shared/tasks'
import {
  createOutputPathClaims,
  mapEngineSnapshot,
  pickTweetDownload,
  suggestedHlsFileName,
  suggestedTweetFileName
} from '../src/main/tasks/plan'

function variant(overrides: Partial<VariantInfo> = {}): VariantInfo {
  return {
    id: 'v-720',
    levelIndex: 0,
    bandwidth: 1_000_000,
    url: 'https://example.com/720.m3u8',
    label: '720p',
    ...overrides
  }
}

function hlsSummary(overrides: Partial<InspectResult> = {}): InspectResult {
  return {
    sessionId: 'session-1',
    inputUrl: 'https://example.com/master.m3u8',
    finalUrl: 'https://example.com/master.m3u8',
    isMaster: true,
    title: '演示视频',
    duration: 0,
    targetDuration: 0,
    segmentCount: 0,
    audioSegmentCount: 0,
    mediaSequence: 0,
    encrypted: false,
    container: 'ts',
    hasEndList: true,
    variants: [],
    selectedVariantId: null,
    audioRenditions: [],
    selectedAudioId: null,
    segments: [],
    audioSegments: [],
    keys: [],
    warnings: [],
    ...overrides
  }
}

function twitterVariant(
  url: string,
  height?: number
): TwitterVideoVariant {
  return { url, contentType: 'video/mp4', height }
}

function twitterMedia(
  id: string,
  variants: TwitterVideoVariant[]
): TwitterMedia {
  return { id, kind: 'video', variants }
}

function tweet(
  media: TwitterMedia[],
  overrides: Partial<TwitterTweetResult> = {}
): TwitterTweetResult {
  return {
    tweetId: '1234567890123456789',
    inputUrl: 'https://x.com/demo/status/1234567890123456789',
    text: 'hello',
    author: { name: 'Demo', screenName: 'demo' },
    media,
    warnings: [],
    ...overrides
  }
}

function taskBase(overrides: Partial<TaskSnapshot> = {}): TaskSnapshot {
  return {
    taskId: 'task-1',
    kind: 'hls',
    sourceUrl: 'https://example.com/master.m3u8',
    status: 'preparing',
    message: '准备中',
    percent: 0,
    bytesDownloaded: 0,
    hasResult: true,
    createdAt: 1000,
    updatedAt: 1000,
    canPause: false,
    canResume: false,
    canCancel: false,
    canRetry: false,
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
    totalSegments: 10,
    completedSegments: 4,
    failedSegments: 0,
    bytesDownloaded: 4096,
    speedBytesPerSecond: 1024,
    percent: 40,
    updatedAt: 2000,
    canPause: true,
    canResume: false,
    canCancel: true,
    canRetry: false,
    ...overrides
  }
}

function tweetEngineSnapshot(
  overrides: Partial<DirectDownloadSnapshot> = {}
): DirectDownloadSnapshot {
  return {
    jobId: 'job-tweet',
    status: 'downloading',
    message: '下载中',
    bytesDownloaded: 2048,
    totalBytes: 8192,
    speedBytesPerSecond: 512,
    percent: 25,
    updatedAt: 3000,
    canPause: true,
    canResume: false,
    canCancel: true,
    canRetry: false,
    ...overrides
  }
}

describe('suggestedHlsFileName', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('includes the selected variant height', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2026, 11, 28, 10, 11, 12))
    const summary = hlsSummary({
      title: '演示视频',
      variants: [
        variant({ id: 'v-720', height: 720 }),
        variant({ id: 'v-800', levelIndex: 1, height: 800 })
      ],
      selectedVariantId: 'v-800'
    })

    expect(suggestedHlsFileName(summary)).toBe(
      '演示视频_800p_20261228-101112.mp4'
    )
  })

  it('still produces a valid file name without a selected variant height', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2026, 11, 28, 10, 11, 12))

    expect(suggestedHlsFileName(hlsSummary({ title: '演示视频' }))).toBe(
      '演示视频_20261228-101112.mp4'
    )
    expect(
      suggestedHlsFileName(
        hlsSummary({
          title: '演示视频',
          variants: [variant({ id: 'v-720', height: undefined })],
          selectedVariantId: 'v-720'
        })
      )
    ).toBe('演示视频_20261228-101112.mp4')
  })
})

describe('pickTweetDownload', () => {
  it('skips media without variants and takes the first downloadable one', () => {
    const first = twitterVariant('https://video.twimg.com/first.mp4', 720)
    const second = twitterVariant('https://video.twimg.com/second.mp4', 1080)
    const media = [
      twitterMedia('m0', []),
      twitterMedia('m1', [first, second]),
      twitterMedia('m2', [
        twitterVariant('https://video.twimg.com/third.mp4', 480)
      ])
    ]

    const pick = pickTweetDownload(tweet(media))

    expect(pick).not.toBeNull()
    expect(pick?.mediaIndex).toBe(1)
    expect(pick?.media).toBe(media[1])
    expect(pick?.variant).toBe(first)
  })

  it('returns null when no media has a downloadable variant', () => {
    expect(pickTweetDownload(tweet([]))).toBeNull()
    expect(
      pickTweetDownload(tweet([twitterMedia('m0', [])]))
    ).toBeNull()
  })
})

describe('suggestedTweetFileName', () => {
  it('omits the media index for a single-media tweet', () => {
    const single = tweet([
      twitterMedia('m0', [twitterVariant('https://video.twimg.com/a.mp4', 720)])
    ])
    const pick = pickTweetDownload(single)
    if (!pick) {
      throw new Error('expected a downloadable variant')
    }

    expect(suggestedTweetFileName(single, pick)).toBe(
      'demo_1234567890123456789_720p.mp4'
    )
  })

  it('adds a 1-based index for multi-media tweets', () => {
    const media = [
      twitterMedia('m0', [twitterVariant('https://video.twimg.com/a.mp4', 720)]),
      twitterMedia('m1', [
        twitterVariant('https://video.twimg.com/b.mp4', 1080)
      ])
    ]
    const multi = tweet(media)

    expect(
      suggestedTweetFileName(multi, {
        media: media[0],
        variant: media[0].variants[0],
        mediaIndex: 0
      })
    ).toBe('demo_1234567890123456789_720p_1.mp4')
    expect(
      suggestedTweetFileName(multi, {
        media: media[1],
        variant: media[1].variants[0],
        mediaIndex: 1
      })
    ).toBe('demo_1234567890123456789_1080p_2.mp4')
  })
})

describe('createOutputPathClaims', () => {
  it('gives a second claim for the same name the next numbered file', () => {
    const claims = createOutputPathClaims(() => false)

    expect(claims.claim('/output', 'name.mp4')).toBe(
      join('/output', 'name.mp4')
    )
    expect(claims.claim('/output', 'name.mp4')).toBe(
      join('/output', 'name (1).mp4')
    )
  })

  it('skips paths the underlying predicate reports as taken', () => {
    const onDisk = new Set([join('/output', 'name.mp4')])
    const claims = createOutputPathClaims((path) => onDisk.has(path))

    expect(claims.claim('/output', 'name.mp4')).toBe(
      join('/output', 'name (1).mp4')
    )
  })

  it('lets a released path be claimed again', () => {
    const claims = createOutputPathClaims(() => false)
    const first = claims.claim('/output', 'name.mp4')
    expect(claims.claim('/output', 'name.mp4')).toBe(
      join('/output', 'name (1).mp4')
    )

    claims.release(first)

    expect(claims.claim('/output', 'name.mp4')).toBe(
      join('/output', 'name.mp4')
    )
  })
})

describe('mapEngineSnapshot', () => {
  it('maps a downloading hls engine snapshot onto the task snapshot', () => {
    const base = taskBase()
    const mapped = mapEngineSnapshot(base, hlsEngineSnapshot())

    expect(mapped).toEqual({
      ...base,
      status: 'downloading',
      message: '下载中',
      percent: 40,
      bytesDownloaded: 4096,
      speedBytesPerSecond: 1024,
      totalSegments: 10,
      completedSegments: 4,
      failedSegments: 0,
      updatedAt: 2000,
      canPause: true,
      canResume: false,
      canCancel: true,
      canRetry: false
    })
  })

  it('maps idle and preparing engine states to the preparing task status', () => {
    const base = taskBase()

    const idle = mapEngineSnapshot(
      base,
      hlsEngineSnapshot({
        status: 'idle',
        message: '待开始',
        percent: 0,
        updatedAt: 2100,
        canPause: false,
        canCancel: false
      })
    )
    const preparing = mapEngineSnapshot(
      base,
      hlsEngineSnapshot({ status: 'preparing', updatedAt: 2200 })
    )

    expect(idle.status).toBe('preparing')
    expect(idle.message).toBe('待开始')
    expect(idle.percent).toBe(0)
    expect(idle.updatedAt).toBe(2100)
    expect(idle.canCancel).toBe(false)
    expect(idle.canRetry).toBe(false)
    expect(idle.hasResult).toBe(true)
    expect(idle.createdAt).toBe(1000)
    expect(idle.sourceUrl).toBe(base.sourceUrl)
    expect(preparing.status).toBe('preparing')
  })

  it('keeps paused, finalizing and cancelled engine statuses', () => {
    const base = taskBase()

    const paused = mapEngineSnapshot(
      base,
      hlsEngineSnapshot({ status: 'paused', canPause: false, canResume: true })
    )
    const finalizing = mapEngineSnapshot(
      base,
      hlsEngineSnapshot({ status: 'finalizing', percent: 96 })
    )
    const cancelled = mapEngineSnapshot(
      base,
      hlsEngineSnapshot({ status: 'cancelled', canCancel: false })
    )

    expect(paused.status).toBe('paused')
    expect(paused.canResume).toBe(true)
    expect(paused.percent).toBe(40)
    expect(paused.hasResult).toBe(true)
    expect(finalizing.status).toBe('finalizing')
    expect(finalizing.percent).toBe(96)
    expect(cancelled.status).toBe('cancelled')
    expect(cancelled.canCancel).toBe(false)
  })

  it('carries terminal engine fields such as output path and error', () => {
    const base = taskBase()

    const failed = mapEngineSnapshot(
      base,
      hlsEngineSnapshot({
        status: 'failed',
        message: '下载失败',
        error: '磁盘已满',
        canPause: false,
        canCancel: false,
        canRetry: true
      })
    )
    const completed = mapEngineSnapshot(
      base,
      hlsEngineSnapshot({
        status: 'completed',
        percent: 100,
        outputPath: '/output/demo.mp4',
        canPause: false,
        canCancel: false
      })
    )

    expect(failed.error).toBe('磁盘已满')
    expect(failed.canRetry).toBe(true)
    expect(failed.outputPath).toBeUndefined()
    expect(completed.outputPath).toBe('/output/demo.mp4')
    expect(completed.error).toBeUndefined()
    expect(completed.percent).toBe(100)
  })

  it('keeps tweet byte counters without segment counters', () => {
    const base = taskBase({ taskId: 'task-2', kind: 'tweet' })
    const mapped = mapEngineSnapshot(
      base,
      tweetEngineSnapshot({
        status: 'completed',
        percent: 100,
        outputPath: '/output/demo_720p.mp4',
        updatedAt: 4000,
        canPause: false,
        canCancel: false
      })
    )

    expect(mapped.kind).toBe('tweet')
    expect(mapped.taskId).toBe('task-2')
    expect(mapped.status).toBe('completed')
    expect(mapped.totalBytes).toBe(8192)
    expect(mapped.bytesDownloaded).toBe(2048)
    expect(mapped.percent).toBe(100)
    expect(mapped.outputPath).toBe('/output/demo_720p.mp4')
    expect(mapped.updatedAt).toBe(4000)
    expect(mapped.canPause).toBe(false)
    expect(mapped.totalSegments).toBeUndefined()
    expect(mapped.completedSegments).toBeUndefined()
    expect(mapped.failedSegments).toBeUndefined()
  })
})

import { defaultFileName } from '@shared/filename'
import type { TaskSnapshot } from '@shared/tasks'
import type { DownloadSnapshot, InspectResult } from '@shared/types'
import type { DirectDownloadSnapshot } from '../download/direct'
import { availableFilePath } from '../download/filename'
import {
  twitterFileName,
  type TwitterMedia,
  type TwitterTweetResult,
  type TwitterVideoVariant
} from '@shared/twitter'

export interface TweetDownloadPick {
  media: TwitterMedia
  variant: TwitterVideoVariant
  mediaIndex: number
}

export function suggestedHlsFileName(summary: InspectResult): string {
  const selected = summary.variants.find(
    (variant) => variant.id === summary.selectedVariantId
  )
  return defaultFileName(summary.title, selected?.height)
}

export function pickTweetDownload(
  tweet: TwitterTweetResult
): TweetDownloadPick | null {
  const mediaIndex = tweet.media.findIndex(
    (item) => item.variants.length > 0
  )
  if (mediaIndex < 0) {
    return null
  }
  const media = tweet.media[mediaIndex]
  return { media, variant: media.variants[0], mediaIndex }
}

export function suggestedTweetFileName(
  tweet: TwitterTweetResult,
  pick: TweetDownloadPick
): string {
  const mediaIndex = tweet.media.length > 1 ? pick.mediaIndex + 1 : undefined
  return twitterFileName(
    tweet.author.screenName,
    tweet.tweetId,
    pick.variant.height,
    mediaIndex
  )
}

export interface OutputPathClaims {
  claim(directory: string, fileName: string): string
  release(path: string): void
}

export function createOutputPathClaims(
  isTaken: (path: string) => boolean
): OutputPathClaims {
  const claimed = new Set<string>()
  return {
    claim(directory, fileName) {
      const path = availableFilePath(
        directory,
        fileName,
        (candidate) => claimed.has(candidate) || isTaken(candidate)
      )
      claimed.add(path)
      return path
    },
    release(path) {
      claimed.delete(path)
    }
  }
}

export type TaskSnapshotBase = Pick<
  TaskSnapshot,
  'taskId' | 'kind' | 'sourceUrl' | 'createdAt'
>

export function mapEngineSnapshot(
  base: TaskSnapshotBase,
  engine: DownloadSnapshot | DirectDownloadSnapshot
): TaskSnapshot {
  const snapshot: TaskSnapshot = {
    ...base,
    hasResult: true,
    status: engine.status === 'idle' ? 'preparing' : engine.status,
    message: engine.message,
    percent: engine.percent,
    bytesDownloaded: engine.bytesDownloaded,
    speedBytesPerSecond: engine.speedBytesPerSecond,
    updatedAt: engine.updatedAt,
    canPause: engine.canPause,
    canResume: engine.canResume,
    canCancel: engine.canCancel,
    canRetry: engine.canRetry
  }
  if (engine.outputPath !== undefined) {
    snapshot.outputPath = engine.outputPath
  }
  if (engine.error !== undefined) {
    snapshot.error = engine.error
  }
  if ('totalSegments' in engine) {
    snapshot.totalSegments = engine.totalSegments
    snapshot.completedSegments = engine.completedSegments
    snapshot.failedSegments = engine.failedSegments
  } else {
    snapshot.totalBytes = engine.totalBytes
  }
  return snapshot
}

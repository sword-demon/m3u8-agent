import type {
  DownloadSegmentState,
  HeaderInput,
  InspectResult,
  NetworkMode
} from './types'
import type { TwitterTweetResult } from './twitter'
import type { ChannelsResolver, ChannelsVideoDetails } from './channels'
import type { DouyinVideoDetails } from './douyin'

export type TaskKind = 'hls' | 'tweet' | 'channels' | 'douyin'

export const TASK_KIND_LABELS: Record<TaskKind, string> = {
  hls: 'HLS',
  tweet: '推文',
  channels: '视频号',
  douyin: '抖音'
}

export type TaskStatus =
  | 'inspecting'
  | 'preparing'
  | 'downloading'
  | 'paused'
  | 'finalizing'
  | 'completed'
  | 'failed'
  | 'cancelled'

export const TASK_TERMINAL_STATUSES: readonly TaskStatus[] = [
  'completed',
  'failed',
  'cancelled'
]

export const TASKS_STATUS_LABELS: Record<TaskStatus, string> = {
  inspecting: '解析中',
  preparing: '准备中',
  downloading: '下载中',
  paused: '已暂停',
  finalizing: '封装中',
  completed: '已完成',
  failed: '失败',
  cancelled: '已取消'
}

export interface TaskSnapshot {
  taskId: string
  kind: TaskKind
  sourceUrl: string
  status: TaskStatus
  message: string
  percent: number
  bytesDownloaded: number
  totalBytes?: number
  speedBytesPerSecond?: number
  totalSegments?: number
  completedSegments?: number
  failedSegments?: number
  outputPath?: string
  error?: string
  hasResult: boolean
  createdAt: number
  updatedAt: number
  canPause: boolean
  canResume: boolean
  canCancel: boolean
  canRetry: boolean
}

export type TaskResult =
  | { kind: 'hls'; result: InspectResult }
  | { kind: 'tweet'; result: TwitterTweetResult }
  | { kind: 'channels'; result: ChannelsVideoDetails }
  | { kind: 'douyin'; result: DouyinVideoDetails }

export type TaskEvent =
  | { type: 'snapshot'; taskId: string; snapshot: TaskSnapshot }
  | { type: 'segment'; taskId: string; segment: DownloadSegmentState }
  | { type: 'removed'; taskId: string }

export interface SubmitTaskRequest {
  kind: TaskKind
  url: string
  headers?: HeaderInput
  networkMode?: NetworkMode
  channelsResolver?: ChannelsResolver
  twitterResolver?: import('./twitter').TwitterResolver
}

import type { DownloadStatus } from '@shared/types'

export interface DownloadState {
  status: DownloadStatus
  message: string
  error?: string
}

export type DownloadTransition =
  | { type: 'prepare'; message: string }
  | { type: 'download'; message: string }
  | { type: 'pause'; message?: string }
  | { type: 'no-space'; error: string }
  | { type: 'fail'; error: string }
  | { type: 'finalize'; message: string }
  | { type: 'complete' }
  | { type: 'cancel' }

const TERMINAL = new Set<DownloadStatus>(['cancelled', 'completed', 'failed'])

export function reduceDownloadState(
  state: DownloadState,
  event: DownloadTransition
): DownloadState {
  if (state.status === 'cancelled' || state.status === 'completed') {
    return state
  }
  if (state.status === 'failed' && event.type !== 'prepare') {
    return state
  }

  switch (event.type) {
    case 'prepare':
      return { status: 'preparing', message: event.message }
    case 'download':
      return { status: 'downloading', message: event.message }
    case 'pause':
      if (TERMINAL.has(state.status) || state.status === 'paused') {
        return state
      }
      return {
        status: 'paused',
        message: event.message || '已暂停',
        error: state.error
      }
    case 'no-space':
      if (
        state.status !== 'downloading' &&
        state.status !== 'preparing' &&
        state.status !== 'finalizing'
      ) {
        return state
      }
      return {
        status: 'paused',
        message: '磁盘空间不足，清理空间后可继续',
        error: event.error
      }
    case 'fail':
      return {
        status: 'failed',
        message: '下载失败',
        error: event.error
      }
    case 'finalize':
      return { status: 'finalizing', message: event.message }
    case 'complete':
      return { status: 'completed', message: '导出完成' }
    case 'cancel':
      return { status: 'cancelled', message: '已取消' }
  }
}

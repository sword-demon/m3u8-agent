import { describe, expect, it } from 'vitest'
import {
  reduceDownloadState,
  type DownloadState
} from '../src/main/download/state'

function downloading(): DownloadState {
  return { status: 'downloading', message: '下载切片 1 / 4' }
}

describe('download state', () => {
  it('lets cancellation replace a later disk-space transition', () => {
    const cancelled = reduceDownloadState(downloading(), {
      type: 'cancel'
    })
    const afterLateDiskEvent = reduceDownloadState(cancelled, {
      type: 'no-space',
      error: 'ENOSPC'
    })

    expect(afterLateDiskEvent.status).toBe('cancelled')
    expect(afterLateDiskEvent.error).toBeUndefined()
  })

  it('pauses on disk space only while the job is still running', () => {
    const paused = reduceDownloadState(downloading(), {
      type: 'no-space',
      error: 'ENOSPC'
    })

    expect(paused).toEqual({
      status: 'paused',
      message: '磁盘空间不足，清理空间后可继续',
      error: 'ENOSPC'
    })
  })

  it('does not let a completion event revive a cancelled job', () => {
    const cancelled = reduceDownloadState(
      { status: 'finalizing', message: '封装中' },
      { type: 'cancel' }
    )
    const revived = reduceDownloadState(cancelled, { type: 'complete' })

    expect(revived.status).toBe('cancelled')
  })
})

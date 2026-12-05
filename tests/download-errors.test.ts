import { describe, expect, it } from 'vitest'
import {
  isAbortError,
  isNoSpaceError,
  isTimeoutError
} from '../src/main/download/errors'

describe('download error classification', () => {
  it('does not treat a request timeout as user cancellation', () => {
    const timeout = new Error('请求超时（30 秒）')
    timeout.name = 'TimeoutError'
    const abort = new Error('操作已取消')
    abort.name = 'AbortError'

    expect(isTimeoutError(timeout)).toBe(true)
    expect(isAbortError(timeout)).toBe(false)
    expect(isAbortError(abort)).toBe(true)
  })

  it('recognizes ENOSPC', () => {
    expect(isNoSpaceError({ code: 'ENOSPC' })).toBe(true)
    expect(isNoSpaceError(new Error('disk'))).toBe(false)
  })
})

import { describe, expect, it } from 'vitest'
import { describeHttpError, HttpError } from '../src/main/hls/http'

describe('describeHttpError', () => {
  it('explains expired and unauthorized links', () => {
    expect(describeHttpError(new HttpError(410, 'https://cdn/x.m3u8'))).toContain(
      '链接已过期'
    )
    expect(describeHttpError(new HttpError(401, 'https://cdn/x.m3u8'))).toContain(
      'Cookie'
    )
    expect(describeHttpError(new HttpError(403, 'https://cdn/x.m3u8'))).toContain(
      'Referer'
    )
  })

  it('keeps retryable statuses transient and deterministic errors final', () => {
    expect(new HttpError(500, 'https://cdn/x').transient).toBe(true)
    expect(new HttpError(429, 'https://cdn/x').transient).toBe(true)
    expect(new HttpError(408, 'https://cdn/x').transient).toBe(true)
    expect(new HttpError(401, 'https://cdn/x').transient).toBe(false)
    expect(new HttpError(403, 'https://cdn/x').transient).toBe(false)
    expect(new HttpError(410, 'https://cdn/x').transient).toBe(false)
  })
})

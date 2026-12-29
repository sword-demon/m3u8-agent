import { net, session } from 'electron'
import { describe, expect, it, vi } from 'vitest'
import { describeHttpError, fetchStream, HttpError } from '../src/main/hls/http'

vi.mock('electron', () => ({
  net: { fetch: vi.fn() },
  session: { fromPartition: vi.fn() }
}))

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

it('bypasses HTTP caching and the cookie jar in both streaming network modes', async () => {
  const systemFetch = vi.mocked(net.fetch).mockResolvedValue(new Response())
  const directFetch = vi.fn().mockResolvedValue(new Response())
  const setProxy = vi.fn().mockResolvedValue(undefined)
  vi.mocked(session.fromPartition).mockReturnValue({ fetch: directFetch, setProxy } as unknown as Electron.Session)
  const url = 'https://fixture.invalid/video.mp4?sig=temporary'
  const headers = { Cookie: 'fixture=manual' }
  for (const mode of ['system', 'direct'] as const) {
    await fetchStream(url, { headers, cache: 'force-cache', credentials: 'include' }, mode)
  }
  for (const fetch of [systemFetch, directFetch]) {
    expect(fetch).toHaveBeenCalledWith(url, { headers, cache: 'no-store', credentials: 'omit' })
  }
  expect(setProxy).toHaveBeenCalledWith({ mode: 'direct' })
})

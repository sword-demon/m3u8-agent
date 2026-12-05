import { beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  HlsConfig,
  LoaderCallbacks,
  LoaderConfiguration,
  LoaderContext
} from 'hls.js'
import { createElectronHlsLoader } from '../src/renderer/src/lib/hls-loader'

const fetchSpy = vi.fn()

vi.stubGlobal('window', {
  api: new Proxy({}, { get: () => fetchSpy })
})

function fragmentContext(
  rangeStart: number | undefined,
  rangeEnd: number | undefined
): LoaderContext {
  return {
    url: 'https://example.com/seg.m4s',
    type: 'media-fragment',
    responseType: 'arraybuffer',
    rangeStart,
    rangeEnd
  } as LoaderContext
}

function startLoad(context: LoaderContext): void {
  const callbacks = {
    onSuccess: vi.fn(),
    onError: vi.fn(),
    onTimeout: vi.fn(),
    onAbort: vi.fn()
  } as unknown as LoaderCallbacks<LoaderContext>
  const Loader = createElectronHlsLoader('session-1')
  const loader = new Loader({} as HlsConfig)
  loader.load(context, {} as LoaderConfiguration, callbacks)
}

describe('createElectronHlsLoader', () => {
  beforeEach(() => {
    fetchSpy.mockReset()
    fetchSpy.mockResolvedValue({
      data: new Uint8Array([0, 0, 0, 24]),
      finalUrl: 'https://example.com/seg.m4s',
      status: 200
    })
  })

  it('sends no Range when hls.js uses its 0/0 default fragment context', async () => {
    startLoad(fragmentContext(0, 0))

    await vi.waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(1))
    expect(fetchSpy).toHaveBeenCalledWith(
      expect.objectContaining({ range: undefined })
    )
  })

  it('converts hls.js exclusive range end to an inclusive HTTP range', async () => {
    startLoad(fragmentContext(0, 1000))

    await vi.waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(1))
    expect(fetchSpy).toHaveBeenCalledWith(
      expect.objectContaining({ range: { start: 0, end: 999 } })
    )
  })

  it('keeps a non-zero range start and subtracts one from the end', async () => {
    startLoad(fragmentContext(500, 1500))

    await vi.waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(1))
    expect(fetchSpy).toHaveBeenCalledWith(
      expect.objectContaining({ range: { start: 500, end: 1499 } })
    )
  })

  it('defaults a missing range start to 0', async () => {
    startLoad(fragmentContext(undefined, 1000))

    await vi.waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(1))
    expect(fetchSpy).toHaveBeenCalledWith(
      expect.objectContaining({ range: { start: 0, end: 999 } })
    )
  })

  it('sends no Range when hls.js omits the range fields', async () => {
    startLoad(fragmentContext(undefined, undefined))

    await vi.waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(1))
    expect(fetchSpy).toHaveBeenCalledWith(
      expect.objectContaining({ range: undefined })
    )
  })
})

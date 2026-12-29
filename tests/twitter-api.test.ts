import { afterEach, describe, expect, it, vi } from 'vitest'
import { inspectTweet } from '../src/main/twitter/api'
import { fetchResource, fetchStream } from '../src/main/hls/http'

vi.mock('../src/main/hls/http', async (importOriginal) => ({
  ...await importOriginal<typeof import('../src/main/hls/http')>(),
  fetchResource: vi.fn(),
  fetchStream: vi.fn()
}))

const officialPayload = {
  __typename: 'Tweet',
  id_str: '12345',
  text: 'Official fixture',
  user: { name: 'Official', screen_name: 'official' },
  mediaDetails: [{
    type: 'video',
    video_info: {
      variants: [{ content_type: 'video/mp4', url: 'https://video.twimg.com/720x1280/official.mp4', bitrate: 1000 }]
    }
  }]
}

const fxPayload = {
  code: 200,
  status: {
    text: 'Fx fixture',
    author: { name: 'Fx User', screen_name: 'fxuser' },
    media: {
      all: [{
        id: 'fx-video',
        type: 'video',
        width: 720,
        height: 1280,
        duration: 4,
        formats: [{ container: 'mp4', bitrate: 900, url: 'https://video.twimg.com/720x1280/fx.mp4' }]
      }]
    }
  }
}

afterEach(() => {
  vi.mocked(fetchResource).mockReset()
  vi.mocked(fetchStream).mockReset()
})

describe('inspectTweet resolver selection', () => {
  it('keeps the official syndication API as the default', async () => {
    vi.mocked(fetchResource).mockResolvedValue({
      url: 'https://cdn.syndication.twimg.com/tweet-result',
      finalUrl: 'https://cdn.syndication.twimg.com/tweet-result',
      status: 200,
      statusText: 'OK',
      headers: {},
      data: new TextEncoder().encode(JSON.stringify(officialPayload))
    })

    const result = await inspectTweet({ url: 'https://x.com/official/status/12345' })

    expect(result.author.screenName).toBe('official')
    expect(fetchResource).toHaveBeenCalledTimes(1)
    expect(fetchStream).not.toHaveBeenCalled()
  })

  it('uses FxTwitter only when selected and passes its parsed response through the shared model', async () => {
    vi.mocked(fetchStream).mockResolvedValue(Response.json(fxPayload))

    const result = await inspectTweet({
      url: 'https://x.com/fxuser/status/12345/video/1',
      networkMode: 'direct',
      resolver: 'fxtwitter'
    })

    expect(result.author.screenName).toBe('fxuser')
    expect(result.media[0].variants[0].url).toBe('https://video.twimg.com/720x1280/fx.mp4')
    expect(fetchResource).not.toHaveBeenCalled()
    expect(fetchStream).toHaveBeenCalledWith(
      'https://api.fxtwitter.com/2/status/12345',
      expect.objectContaining({
        method: 'GET',
        headers: expect.objectContaining({ Accept: 'application/json' }),
        redirect: 'follow'
      }),
      'direct'
    )
  })

})

import { describe, expect, it } from 'vitest'
import {
  TwitterInspectError,
  isTwitterStatusUrl,
  mapFxTweetResult,
  mapTweetResult,
  parseTweetStatusUrl,
  syndicationToken,
  twitterFileName
} from '../src/shared/twitter'

const STATUS_URL = 'https://x.com/ycombinator/status/1927771905756369154'

function errorCode(run: () => unknown): string | undefined {
  try {
    run()
    return undefined
  } catch (error) {
    return error instanceof TwitterInspectError ? error.code : 'NOT_WRAPPED'
  }
}

function tweet(body: Record<string, unknown>): Record<string, unknown> {
  return {
    __typename: 'Tweet',
    id_str: '123',
    text: 'hello world',
    created_at: '2026-01-02T03:04:05.000Z',
    user: { name: 'Fixture', screen_name: 'fixture', profile_image_url_https: 'https://pbs.twimg.com/a.jpg' },
    ...body
  }
}

function videoMedia(options: {
  height?: number
  type?: string
  variants?: unknown[]
  duration_millis?: number
}): Record<string, unknown> {
  return {
    type: options.type ?? 'video',
    media_url_https: 'https://pbs.twimg.com/poster.jpg',
    original_info: { width: 1280, height: 720 },
    video_info: {
      duration_millis: options.duration_millis ?? 12_500,
      variants: options.variants ?? [
        {
          content_type: 'application/x-mpegURL',
          url: 'https://video.twimg.com/x/pl/abc.m3u8'
        },
        {
          content_type: 'video/mp4',
          bitrate: 832_000,
          url: 'https://video.twimg.com/x/vid/avc1/640x360/a.mp4'
        },
        {
          content_type: 'video/mp4',
          bitrate: 2_176_000,
          url: 'https://video.twimg.com/x/vid/avc1/1280x720/b.mp4'
        },
        {
          content_type: 'video/mp4',
          bitrate: 256_000,
          url: 'https://video.twimg.com/x/vid/avc1/480x270/c.mp4'
        }
      ]
    }
  }
}

describe('parseTweetStatusUrl', () => {
  it('accepts x/twitter status links and common variants', () => {
    expect(parseTweetStatusUrl(STATUS_URL)).toEqual({
      tweetId: '1927771905756369154'
    })
    expect(
      parseTweetStatusUrl('https://twitter.com/YCombinator/status/123?s=20&t=x')
    ).toEqual({ tweetId: '123' })
    expect(
      parseTweetStatusUrl('https://mobile.twitter.com/foo/statuses/456')
    ).toEqual({ tweetId: '456' })
    expect(parseTweetStatusUrl('https://x.com/i/status/789')).toEqual({
      tweetId: '789'
    })
    expect(parseTweetStatusUrl('https://x.com/i/web/status/790')).toEqual({
      tweetId: '790'
    })
    expect(
      parseTweetStatusUrl('http://www.x.com/foo/status/791/video/1')
    ).toEqual({ tweetId: '791' })
    expect(parseTweetStatusUrl('https://x.com/foo/status/792#frag')).toEqual({
      tweetId: '792'
    })
    expect(isTwitterStatusUrl(' https://x.com/foo/status/793 ')).toBe(true)
  })

  it('rejects non-status links and invalid ids', () => {
    expect(parseTweetStatusUrl('https://x.com/home')).toBeNull()
    expect(parseTweetStatusUrl('https://example.com/foo/status/123')).toBeNull()
    expect(parseTweetStatusUrl('https://x.com/foo/status/abc')).toBeNull()
    expect(parseTweetStatusUrl('https://x.com/foo/status/')).toBeNull()
    expect(
      parseTweetStatusUrl('https://x.com/foo/status/12345678901234567890')
    ).toBeNull()
    expect(parseTweetStatusUrl('https://x.com/foo/statuses')).toBeNull()
    expect(parseTweetStatusUrl('')).toBeNull()
    expect(isTwitterStatusUrl('https://example.com/master.m3u8')).toBe(false)
  })
})

describe('syndicationToken', () => {
  it('is deterministic, non-empty and free of padding characters', () => {
    const first = syndicationToken('1927771905756369154')
    expect(first).toBe(syndicationToken('1927771905756369154'))
    expect(first.length).toBeGreaterThan(0)
    expect(first).not.toMatch(/[.0]/)

    for (const id of ['1', '20', '123', '2130578948488876505']) {
      const token = syndicationToken(id)
      expect(token.length).toBeGreaterThan(0)
      expect(token).not.toMatch(/[.0]/)
    }
    expect(syndicationToken('20')).not.toBe(syndicationToken('123'))
  })
})

describe('mapTweetResult', () => {
  it('maps a normal video and sorts mp4 variants by height then bitrate', () => {
    const result = mapTweetResult(
      tweet({ mediaDetails: [videoMedia({})] }),
      STATUS_URL
    )
    expect(result.tweetId).toBe('1927771905756369154')
    expect(result.author).toEqual({
      name: 'Fixture',
      screenName: 'fixture',
      avatarUrl: 'https://pbs.twimg.com/a.jpg'
    })
    expect(result.text).toBe('hello world')
    expect(result.createdAt).toBe('2026-01-02T03:04:05.000Z')
    expect(result.warnings).toEqual([])
    expect(result.media).toHaveLength(1)

    const media = result.media[0]
    expect(media.kind).toBe('video')
    expect(media.durationSeconds).toBe(12.5)
    expect(media.posterUrl).toBe('https://pbs.twimg.com/poster.jpg')
    expect(media.hlsUrl).toBe('https://video.twimg.com/x/pl/abc.m3u8')
    expect(media.variants.map((variant) => variant.height)).toEqual([
      720, 360, 270
    ])
    expect(media.variants[0]).toMatchObject({
      width: 1280,
      height: 720,
      bitrate: 2_176_000,
      contentType: 'video/mp4'
    })
  })

  it('maps animated_gif without duration or hls', () => {
    const result = mapTweetResult(
      tweet({
        mediaDetails: [
          {
            type: 'animated_gif',
            media_url_https: 'https://pbs.twimg.com/thumb.jpg',
            video_info: {
              variants: [
                {
                  content_type: 'video/mp4',
                  bitrate: 0,
                  url: 'https://video.twimg.com/tweet_video/abc.mp4'
                }
              ]
            }
          }
        ]
      }),
      STATUS_URL
    )
    const media = result.media[0]
    expect(media.kind).toBe('animated_gif')
    expect(media.durationSeconds).toBeUndefined()
    expect(media.hlsUrl).toBeUndefined()
    expect(media.variants).toHaveLength(1)
    expect(media.variants[0].width).toBeUndefined()
  })

  it('maps multiple videos as separate media entries', () => {
    const result = mapTweetResult(
      tweet({
        mediaDetails: [
          videoMedia({}),
          videoMedia({
            variants: [
              {
                content_type: 'video/mp4',
                bitrate: 1_000_000,
                url: 'https://video.twimg.com/y/vid/avc1/720x1280/d.mp4'
              }
            ]
          })
        ]
      }),
      STATUS_URL
    )
    expect(result.media).toHaveLength(2)
    expect(result.media[0].id).not.toBe(result.media[1].id)
    expect(result.media[1].variants[0].height).toBe(1280)
  })

  it('falls back to quoted tweet media with a warning', () => {
    const result = mapTweetResult(
      tweet({
        mediaDetails: [],
        quoted_tweet: tweet({ mediaDetails: [videoMedia({})] })
      }),
      STATUS_URL
    )
    expect(result.media).toHaveLength(1)
    expect(result.warnings).toContain('视频位于引用推文中')
  })

  it('reports NO_VIDEO for photos and for tweets without media', () => {
    expect(
      errorCode(() =>
        mapTweetResult(
          tweet({
            mediaDetails: [
              {
                type: 'photo',
                media_url_https: 'https://pbs.twimg.com/media/a.jpg',
                video_info: {}
              }
            ],
            photos: [{ url: 'https://pbs.twimg.com/media/a.jpg' }]
          }),
          STATUS_URL
        )
      )
    ).toBe('NO_VIDEO')

    expect(
      errorCode(() => mapTweetResult(tweet({}), STATUS_URL))
    ).toBe('NO_VIDEO')

    expect(
      errorCode(() =>
        mapTweetResult(
          tweet({ mediaDetails: [{ type: 'video', video_info: { variants: [] } }] }),
          STATUS_URL
        )
      )
    ).toBe('NO_VIDEO')
  })

  it('distinguishes deleted and unavailable tombstones', () => {
    expect(
      errorCode(() =>
        mapTweetResult(
          {
            __typename: 'TweetTombstone',
            tombstone: { text: { text: 'This post was deleted by the post author.' } }
          },
          STATUS_URL
        )
      )
    ).toBe('DELETED')

    const suspended = errorCode(() =>
      mapTweetResult(
        {
          __typename: 'TweetTombstone',
          tombstone: { text: { text: 'This post is from a suspended account.' } }
        },
        STATUS_URL
      )
    )
    expect(suspended).toBe('DELETED')

    expect(
      errorCode(() =>
        mapTweetResult(
          { __typename: 'TweetTombstone', tombstone: {} },
          STATUS_URL
        )
      )
    ).toBe('UNAVAILABLE')
    expect(
      errorCode(() =>
        mapTweetResult({ __typename: 'TweetTombstone' }, STATUS_URL)
      )
    ).toBe('UNAVAILABLE')
  })

  it('reports EMPTY for an empty payload and UNEXPECTED for unknown types', () => {
    expect(errorCode(() => mapTweetResult({}, STATUS_URL))).toBe('EMPTY')
    expect(errorCode(() => mapTweetResult(null, STATUS_URL))).toBe('EMPTY')
    expect(errorCode(() => mapTweetResult('nope', STATUS_URL))).toBe('EMPTY')
    expect(errorCode(() => mapTweetResult([], STATUS_URL))).toBe('EMPTY')
    expect(
      errorCode(() =>
        mapTweetResult({ __typename: 'TweetWithVisibilityResults' }, STATUS_URL)
      )
    ).toBe('UNEXPECTED')
    expect(
      errorCode(() => mapTweetResult(tweet({}), 'https://x.com/home'))
    ).toBe('BAD_ID')
  })

  it('tolerates missing author and text fields', () => {
    const result = mapTweetResult(
      {
        __typename: 'Tweet',
        mediaDetails: [videoMedia({})]
      },
      STATUS_URL
    )
    expect(result.author.name).toBe('未知作者')
    expect(result.author.screenName).toBe('unknown')
    expect(result.text).toBe('')
    expect(result.createdAt).toBeUndefined()
  })
})

describe('mapFxTweetResult', () => {
  it('maps FxTwitter videos, sorts MP4 variants, and preserves GIF entries', () => {
    const result = mapFxTweetResult({
      code: 200,
      status: {
        text: 'FxTwitter fixture',
        created_at: '2026-12-30T00:00:00Z',
        author: { name: 'Fx Fixture', screen_name: 'fxfixture', avatar_url: 'https://pbs.twimg.com/avatar.jpg' },
        media: { all: [
          {
            id: 'video-1', type: 'video', width: 720, height: 1280, duration: 4,
            thumbnail_url: 'https://pbs.twimg.com/poster.jpg',
            formats: [
              { container: 'm3u8', url: 'https://video.twimg.com/video.m3u8' },
              { container: 'mp4', bitrate: 100, url: 'https://video.twimg.com/640x360/low.mp4' },
              { container: 'mp4', bitrate: 200, url: 'https://video.twimg.com/720x1280/high.mp4' }
            ]
          },
          {
            id: 'gif-1', type: 'gif', width: 320, height: 240, duration: 2,
            url: 'https://video.twimg.com/gif.mp4', formats: []
          },
          { id: 'photo-1', type: 'photo', url: 'https://pbs.twimg.com/photo.jpg' }
        ] }
      }
    }, STATUS_URL)

    expect(result.author.screenName).toBe('fxfixture')
    expect(result.media).toHaveLength(2)
    expect(result.media[0]).toMatchObject({
      id: 'video-1', kind: 'video', width: 720, height: 1280,
      hlsUrl: 'https://video.twimg.com/video.m3u8'
    })
    expect(result.media[0].variants.map((variant) => variant.height)).toEqual([1280, 360])
    expect(result.media[1]).toMatchObject({ kind: 'animated_gif', variants: [] })
  })

  it('maps unavailable and empty FxTwitter responses to stable errors', () => {
    expect(errorCode(() => mapFxTweetResult({ code: 404 }, STATUS_URL))).toBe('NOT_FOUND')
    expect(errorCode(() => mapFxTweetResult({ code: 403 }, STATUS_URL))).toBe('UNAVAILABLE')
    expect(errorCode(() => mapFxTweetResult({ code: 200, status: {} }, STATUS_URL))).toBe('NO_VIDEO')
  })
})

describe('twitterFileName', () => {
  it('builds handle, tweet id, height and media index', () => {
    expect(
      twitterFileName('ycombinator', '1927771905756369154', 1080)
    ).toBe('ycombinator_1927771905756369154_1080p.mp4')
    expect(twitterFileName('ycombinator', '1927771905756369154', 720, 2)).toBe(
      'ycombinator_1927771905756369154_720p_2.mp4'
    )
    expect(twitterFileName('ycombinator', '123')).toBe(
      'ycombinator_123.mp4'
    )
  })

  it('sanitizes unsafe characters in the handle', () => {
    expect(twitterFileName('bad/name:1', '123', 360)).toBe(
      'bad_name_1_123_360p.mp4'
    )
    expect(twitterFileName('', '123')).toBe('tweet_123.mp4')
  })
})

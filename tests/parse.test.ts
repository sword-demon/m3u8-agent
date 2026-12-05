import { describe, expect, it } from 'vitest'
import {
  deriveIvHex,
  parsePlaylist,
  UnsupportedManifestError
} from '../src/main/hls/parse'

describe('parsePlaylist', () => {
  it('parses a master playlist with variants and audio renditions', () => {
    const playlist = `#EXTM3U
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio",NAME="中文",DEFAULT=YES,URI="audio/zh.m3u8"
#EXT-X-STREAM-INF:BANDWIDTH=800000,RESOLUTION=1280x720,CODECS="avc1.4d401f,mp4a.40.2",AUDIO="audio"
video/720p.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=2400000,RESOLUTION=1920x1080,CODECS="avc1.640028,mp4a.40.2",AUDIO="audio"
video/1080p.m3u8
`
    const parsed = parsePlaylist(
      playlist,
      'https://cdn.example.com/path/master.m3u8'
    )
    expect(parsed.kind).toBe('master')
    if (parsed.kind !== 'master') return
    expect(parsed.variants).toHaveLength(2)
    expect(parsed.variants[1].width).toBe(1920)
    expect(parsed.variants[1].url).toBe(
      'https://cdn.example.com/path/video/1080p.m3u8'
    )
    expect(parsed.audioRenditions[0].url).toBe(
      'https://cdn.example.com/path/audio/zh.m3u8'
    )
    expect(parsed.audioRenditions[0].isDefault).toBe(true)
  })

  it('parses AES-128 keys, explicit IVs and key rotation', () => {
    const playlist = `#EXTM3U
#EXT-X-MEDIA-SEQUENCE:7
#EXT-X-TARGETDURATION:6
#EXT-X-KEY:METHOD=AES-128,URI="../keys/a.key",IV=0x0102030405060708090a0b0c0d0e0f10
#EXTINF:6.0,
seg-7.ts
#EXT-X-KEY:METHOD=AES-128,URI="/keys/b.key"
#EXTINF:6.0,
seg-8.ts
#EXT-X-ENDLIST
`
    const parsed = parsePlaylist(
      playlist,
      'https://cdn.example.com/a/b/index.m3u8'
    )
    expect(parsed.kind).toBe('media')
    if (parsed.kind !== 'media') return
    expect(parsed.keys).toHaveLength(2)
    expect(parsed.segments[0].keyUri).toBe(
      'https://cdn.example.com/a/keys/a.key'
    )
    expect(parsed.segments[0].ivHex).toBe(
      '0102030405060708090a0b0c0d0e0f10'
    )
    expect(parsed.segments[0].ivSource).toBe('explicit')
    expect(parsed.segments[1].keyUri).toBe(
      'https://cdn.example.com/keys/b.key'
    )
    expect(parsed.segments[1].ivHex).toBe(deriveIvHex(8))
    expect(parsed.segments[1].ivSource).toBe('derived')
    expect(parsed.endList).toBe(true)
  })

  it('parses byte ranges, fMP4 maps and discontinuities', () => {
    const playlist = `#EXTM3U
#EXT-X-MAP:URI="init.mp4",BYTERANGE="100@0"
#EXT-X-BYTERANGE:200@100
#EXTINF:4.0,
media.mp4
#EXT-X-DISCONTINUITY
#EXT-X-BYTERANGE:300
#EXTINF:4.0,
media.mp4
#EXT-X-ENDLIST
`
    const parsed = parsePlaylist(
      playlist,
      'https://cdn.example.com/v/index.m3u8'
    )
    expect(parsed.kind).toBe('media')
    if (parsed.kind !== 'media') return
    expect(parsed.container).toBe('fmp4')
    expect(parsed.hasMap).toBe(true)
    expect(parsed.segments[0].map?.byteRange).toEqual({
      offset: 0,
      length: 100
    })
    expect(parsed.segments[0].byteRange).toEqual({
      offset: 100,
      length: 200
    })
    expect(parsed.segments[1].byteRange).toEqual({
      offset: 300,
      length: 300
    })
    expect(parsed.segments[1].discontinuity).toBe(true)
  })

  it('rejects SAMPLE-AES and non-identity key formats', () => {
    const sampleAes = `#EXTM3U
#EXT-X-KEY:METHOD=SAMPLE-AES,URI="key"
#EXTINF:4,
seg.ts
#EXT-X-ENDLIST
`
    expect(() =>
      parsePlaylist(sampleAes, 'https://cdn.example.com/index.m3u8')
    ).toThrow(UnsupportedManifestError)

    const drm = `#EXTM3U
#EXT-X-KEY:METHOD=AES-128,URI="key",KEYFORMAT="com.apple.streamingkeydelivery"
#EXTINF:4,
seg.ts
#EXT-X-ENDLIST
`
    expect(() =>
      parsePlaylist(drm, 'https://cdn.example.com/index.m3u8')
    ).toThrow(UnsupportedManifestError)
  })

  it('rejects low-latency part playlists and empty media playlists', () => {
    const lowLatency = `#EXTM3U
#EXT-X-PART:DURATION=1,URI="part.mp4"
#EXT-X-ENDLIST
`
    expect(() =>
      parsePlaylist(lowLatency, 'https://cdn.example.com/index.m3u8')
    ).toThrow(UnsupportedManifestError)

    expect(() =>
      parsePlaylist('#EXTM3U\n#EXT-X-ENDLIST', 'https://cdn.example.com/index.m3u8')
    ).toThrow(UnsupportedManifestError)
  })
})

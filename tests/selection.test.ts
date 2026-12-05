import { describe, expect, it } from 'vitest'
import type { AudioRenditionInfo, VariantInfo } from '../src/shared/types'
import {
  audioOptionsForVariant,
  pickAudioRendition
} from '../src/shared/selection'

function rendition(
  id: string,
  groupId: string,
  extra: Partial<AudioRenditionInfo> = {}
): AudioRenditionInfo {
  return {
    id,
    groupId,
    name: id,
    isDefault: false,
    autoselect: false,
    url: `https://cdn.example/${id}.m3u8`,
    ...extra
  }
}

function variant(audioGroupId?: string): VariantInfo {
  return {
    id: 'v0',
    levelIndex: 0,
    bandwidth: 1,
    audioGroupId,
    url: 'https://cdn.example/video.m3u8',
    label: 'video'
  }
}

describe('audio selection', () => {
  it('does not offer a rendition the session picker will refuse', () => {
    const renditions = [
      rendition('a0', 'other', { isDefault: true })
    ]
    const selected = variant(undefined)

    const offered = audioOptionsForVariant(selected, renditions)
    const loaded = pickAudioRendition(
      renditions,
      selected.audioGroupId,
      offered[0]?.id
    )

    expect(offered.map((item) => item.id)).toEqual([])
    expect(loaded).toBeUndefined()
  })

  it('keeps the requested group rendition ahead of the default', () => {
    const renditions = [
      rendition('a0', 'audio', { isDefault: true }),
      rendition('a1', 'audio')
    ]

    expect(
      pickAudioRendition(renditions, 'audio', 'a1')?.id
    ).toBe('a1')
    expect(
      audioOptionsForVariant(variant('audio'), renditions).map(
        (item) => item.id
      )
    ).toEqual(['a0', 'a1'])
  })

  it('treats an explicit null request as no separate audio track', () => {
    const renditions = [rendition('a0', 'audio', { isDefault: true })]
    expect(pickAudioRendition(renditions, 'audio', null)).toBeUndefined()
  })
})

import type {
  AudioRenditionInfo,
  ByteRange,
  IvSource,
  MediaContainer,
  MediaMapInfo,
  VariantInfo
} from '@shared/types'

export interface ParsedKey {
  id: string
  scope: 'video' | 'audio'
  method: 'AES-128'
  uri: string
  keyFormat: string
  explicitIvHex?: string
  segmentCount: number
}

export interface ParsedSegment {
  index: number
  sequence: number
  url: string
  duration: number
  title?: string
  byteRange?: ByteRange
  map?: MediaMapInfo
  keyId: string | null
  keyUri?: string
  ivHex?: string
  ivSource: IvSource
  discontinuity: boolean
}

export interface ParsedMediaPlaylist {
  kind: 'media'
  url: string
  title: string
  playlistType?: string
  targetDuration: number
  mediaSequence: number
  duration: number
  segments: ParsedSegment[]
  keys: ParsedKey[]
  encrypted: boolean
  endList: boolean
  hasMap: boolean
  container: MediaContainer
  warnings: string[]
}

export interface ParsedMasterPlaylist {
  kind: 'master'
  url: string
  title: string
  variants: VariantInfo[]
  audioRenditions: AudioRenditionInfo[]
  warnings: string[]
}

export type ParsedPlaylist = ParsedMasterPlaylist | ParsedMediaPlaylist

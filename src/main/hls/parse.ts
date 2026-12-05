import type {
  AudioRenditionInfo,
  ByteRange,
  IvSource,
  MediaContainer,
  VariantInfo
} from '@shared/types'
import type {
  ParsedKey,
  ParsedMasterPlaylist,
  ParsedMediaPlaylist,
  ParsedPlaylist,
  ParsedSegment
} from './types'

export class UnsupportedManifestError extends Error {
  readonly code = 'UNSUPPORTED_MANIFEST'

  constructor(message: string) {
    super(message)
    this.name = 'UnsupportedManifestError'
  }
}

interface PendingByteRange {
  length: number
  offset?: number
}

interface PendingMap {
  url: string
  byteRange?: ByteRange
}

export function parsePlaylist(
  source: string,
  baseUrl: string,
  scope: 'video' | 'audio' = 'video'
): ParsedPlaylist {
  const lines = source
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)

  if (lines.some((line) => line.startsWith('#EXT-X-STREAM-INF'))) {
    return parseMasterPlaylist(lines, baseUrl)
  }

  return parseMediaPlaylist(lines, baseUrl, scope)
}

function parseMasterPlaylist(
  lines: string[],
  baseUrl: string
): ParsedMasterPlaylist {
  const variants: VariantInfo[] = []
  const audioRenditions: AudioRenditionInfo[] = []
  const warnings: string[] = []
  let pendingStream: Record<string, string> | null = null
  let audioIndex = 0

  for (const line of lines) {
    if (line.startsWith('#EXT-X-MEDIA:')) {
      const attributes = parseAttributeList(line.slice('#EXT-X-MEDIA:'.length))
      if ((attributes.TYPE || '').toUpperCase() !== 'AUDIO') {
        continue
      }

      const groupId = attributes['GROUP-ID'] || ''
      const name = attributes.NAME || `Audio ${audioIndex + 1}`
      const uri = attributes.URI
      audioRenditions.push({
        id: `a${audioIndex}`,
        groupId,
        name,
        language: attributes.LANGUAGE,
        isDefault: attributes.DEFAULT?.toUpperCase() === 'YES',
        autoselect: attributes.AUTOSELECT?.toUpperCase() === 'YES',
        channels: attributes.CHANNELS,
        url: uri ? resolveUrl(baseUrl, uri) : undefined
      })
      audioIndex += 1
      continue
    }

    if (line.startsWith('#EXT-X-STREAM-INF:')) {
      pendingStream = parseAttributeList(
        line.slice('#EXT-X-STREAM-INF:'.length)
      )
      continue
    }

    if (line.startsWith('#EXT-X-I-FRAME-STREAM-INF:')) {
      warnings.push('已忽略 I-frame-only variant，首版不提供该下载模式')
      continue
    }

    if (line.startsWith('#') || !pendingStream) {
      continue
    }

    const attributes = pendingStream
    pendingStream = null
    const bandwidth = Number(attributes.BANDWIDTH || 0)
    const resolution = parseResolution(attributes.RESOLUTION)
    const levelIndex = variants.length
    const url = resolveUrl(baseUrl, line)
    const heightLabel = resolution?.height ? `${resolution.height}p` : ''
    const bandwidthLabel = bandwidth
      ? `${Math.round(bandwidth / 1000)} kbps`
      : ''

    variants.push({
      id: `v${levelIndex}`,
      levelIndex,
      bandwidth,
      averageBandwidth: attributes['AVERAGE-BANDWIDTH']
        ? Number(attributes['AVERAGE-BANDWIDTH'])
        : undefined,
      width: resolution?.width,
      height: resolution?.height,
      codecs: attributes.CODECS,
      frameRate: attributes['FRAME-RATE']
        ? Number(attributes['FRAME-RATE'])
        : undefined,
      audioGroupId: attributes.AUDIO,
      subtitleGroupId: attributes.SUBTITLES,
      url,
      label: [heightLabel, bandwidthLabel].filter(Boolean).join(' · ') || line
    })
  }

  if (variants.length === 0) {
    throw new UnsupportedManifestError('master playlist 中没有可用的视频 variant')
  }

  return {
    kind: 'master',
    url: baseUrl,
    title: titleFromUrl(baseUrl),
    variants,
    audioRenditions,
    warnings
  }
}

function parseMediaPlaylist(
  lines: string[],
  baseUrl: string,
  scope: 'video' | 'audio'
): ParsedMediaPlaylist {
  const segments: ParsedSegment[] = []
  const keys = new Map<string, ParsedKey>()
  const keyUsage = new Map<string, number>()
  const lastRangeEnd = new Map<string, number>()
  const warnings: string[] = []

  let mediaSequence = 0
  let targetDuration = 0
  let playlistType: string | undefined
  let endList = false
  let hasMap = false
  let currentKey: ParsedKey | null = null
  let currentMap: PendingMap | null = null
  let pendingByteRange: PendingByteRange | null = null
  let pendingDuration: number | null = null
  let pendingTitle: string | undefined
  let discontinuity = false
  let keyCounter = 0

  for (const line of lines) {
    if (line.startsWith('#EXT-X-MEDIA-SEQUENCE:')) {
      mediaSequence = toInteger(line.slice('#EXT-X-MEDIA-SEQUENCE:'.length))
      continue
    }

    if (line.startsWith('#EXT-X-TARGETDURATION:')) {
      targetDuration = Number(
        line.slice('#EXT-X-TARGETDURATION:'.length).trim()
      )
      continue
    }

    if (line.startsWith('#EXT-X-PLAYLIST-TYPE:')) {
      playlistType = line.slice('#EXT-X-PLAYLIST-TYPE:'.length).trim()
      continue
    }

    if (line.startsWith('#EXT-X-KEY:')) {
      const attributes = parseAttributeList(line.slice('#EXT-X-KEY:'.length))
      currentKey = parseKey(attributes, baseUrl, keyCounter++, scope)
      if (currentKey) {
        keys.set(currentKey.id, currentKey)
      }
      continue
    }

    if (line.startsWith('#EXT-X-MAP:')) {
      const attributes = parseAttributeList(line.slice('#EXT-X-MAP:'.length))
      const uri = attributes.URI
      if (!uri) {
        throw new UnsupportedManifestError('EXT-X-MAP 缺少 URI')
      }
      const mapUrl = resolveUrl(baseUrl, uri)
      const mapRange = attributes.BYTERANGE
        ? resolveByteRange(
            parseByteRange(attributes.BYTERANGE),
            mapUrl,
            lastRangeEnd
          )
        : undefined
      if (mapRange) {
        lastRangeEnd.set(mapUrl, mapRange.offset + mapRange.length)
      }
      currentMap = {
        url: mapUrl,
        byteRange: mapRange
      }
      hasMap = true
      continue
    }

    if (line.startsWith('#EXT-X-BYTERANGE:')) {
      pendingByteRange = parseByteRange(
        line.slice('#EXT-X-BYTERANGE:'.length)
      )
      continue
    }

    if (line.startsWith('#EXTINF:')) {
      const payload = line.slice('#EXTINF:'.length)
      const commaIndex = payload.indexOf(',')
      const durationText =
        commaIndex >= 0 ? payload.slice(0, commaIndex) : payload
      pendingDuration = Number(durationText.trim())
      pendingTitle =
        commaIndex >= 0 ? payload.slice(commaIndex + 1).trim() || undefined : undefined
      continue
    }

    if (line === '#EXT-X-DISCONTINUITY') {
      discontinuity = true
      continue
    }

    if (line === '#EXT-X-ENDLIST') {
      endList = true
      continue
    }

    if (line.startsWith('#EXT-X-PART:') || line.startsWith('#EXT-X-PART-INF:')) {
      throw new UnsupportedManifestError('低延迟 HLS（EXT-X-PART）暂不支持')
    }

    if (line === '#EXT-X-GAP') {
      warnings.push('清单包含 EXT-X-GAP，相关切片可能无法下载')
      continue
    }

    if (line.startsWith('#')) {
      continue
    }

    const segmentUrl = resolveUrl(baseUrl, line)
    const sequence = mediaSequence + segments.length
    const resolvedRange = pendingByteRange
      ? resolveByteRange(pendingByteRange, segmentUrl, lastRangeEnd)
      : undefined
    if (resolvedRange) {
      lastRangeEnd.set(
        segmentUrl,
        resolvedRange.offset + resolvedRange.length
      )
    }

    const ivHex = currentKey
      ? currentKey.explicitIvHex || deriveIvHex(sequence)
      : undefined
    const ivSource: IvSource = currentKey
      ? currentKey.explicitIvHex
        ? 'explicit'
        : 'derived'
      : 'none'

    const map = currentMap
      ? {
          url: currentMap.url,
          byteRange: currentMap.byteRange,
          keyId: currentKey?.id || null,
          keyUri: currentKey?.uri,
          ivHex,
          ivSource
        }
      : undefined

    segments.push({
      index: segments.length,
      sequence,
      url: segmentUrl,
      duration: Number.isFinite(pendingDuration) ? pendingDuration || 0 : 0,
      title: pendingTitle,
      byteRange: resolvedRange,
      map,
      keyId: currentKey?.id || null,
      keyUri: currentKey?.uri,
      ivHex,
      ivSource,
      discontinuity
    })

    if (currentKey) {
      keyUsage.set(currentKey.id, (keyUsage.get(currentKey.id) || 0) + 1)
    }
    pendingByteRange = null
    pendingDuration = null
    pendingTitle = undefined
    discontinuity = false
  }

  if (segments.length === 0) {
    throw new UnsupportedManifestError('media playlist 中没有可用切片')
  }

  const parsedKeys = Array.from(keys.values()).map((key) => ({
    ...key,
    segmentCount: keyUsage.get(key.id) || 0
  }))

  return {
    kind: 'media',
    url: baseUrl,
    title: titleFromUrl(baseUrl),
    playlistType,
    targetDuration,
    mediaSequence,
    duration: segments.reduce((sum, segment) => sum + segment.duration, 0),
    segments,
    keys: parsedKeys,
    encrypted: parsedKeys.length > 0,
    endList,
    hasMap,
    container: detectContainer(segments, hasMap),
    warnings
  }
}

function parseKey(
  attributes: Record<string, string>,
  baseUrl: string,
  counter: number,
  scope: 'video' | 'audio'
): ParsedKey | null {
  const method = (attributes.METHOD || '').toUpperCase()
  if (!method || method === 'NONE') {
    return null
  }
  if (method !== 'AES-128') {
    throw new UnsupportedManifestError(
      `不支持的加密方法 ${method}；首版仅支持 AES-128`
    )
  }

  const keyFormat = attributes.KEYFORMAT || 'identity'
  if (keyFormat !== 'identity') {
    throw new UnsupportedManifestError(
      `不支持的 KEYFORMAT ${keyFormat}；首版仅支持 identity`
    )
  }

  const uri = attributes.URI
  if (!uri) {
    throw new UnsupportedManifestError('AES-128 的 EXT-X-KEY 缺少 URI')
  }
  const resolvedUri = resolveUrl(baseUrl, uri)
  if (!/^https?:\/\//i.test(resolvedUri)) {
    throw new UnsupportedManifestError(`不支持的密钥 URI：${resolvedUri}`)
  }

  return {
    id: `k${scope}-${counter}`,
    scope,
    method: 'AES-128',
    uri: resolvedUri,
    keyFormat,
    explicitIvHex: attributes.IV ? normalizeIvHex(attributes.IV) : undefined,
    segmentCount: 0
  }
}

function parseAttributeList(input: string): Record<string, string> {
  const result: Record<string, string> = {}
  let current = ''
  let inQuotes = false

  const flush = (): void => {
    const part = current.trim()
    current = ''
    if (!part) {
      return
    }
    const equalsIndex = part.indexOf('=')
    if (equalsIndex < 0) {
      return
    }
    const key = part.slice(0, equalsIndex).trim()
    let value = part.slice(equalsIndex + 1).trim()
    if (value.startsWith('"') && value.endsWith('"')) {
      value = value.slice(1, -1)
    }
    result[key] = value
  }

  for (const character of input) {
    if (character === '"') {
      inQuotes = !inQuotes
      current += character
      continue
    }
    if (character === ',' && !inQuotes) {
      flush()
      continue
    }
    current += character
  }
  flush()
  return result
}

function parseResolution(
  value: string | undefined
): { width: number; height: number } | undefined {
  if (!value) {
    return undefined
  }
  const match = /^(\d+)x(\d+)$/i.exec(value)
  if (!match) {
    return undefined
  }
  return {
    width: Number(match[1]),
    height: Number(match[2])
  }
}

function parseByteRange(value: string): PendingByteRange {
  const [lengthText, offsetText] = value.split('@')
  const length = Number(lengthText)
  if (!Number.isFinite(length) || length < 0) {
    throw new UnsupportedManifestError(`无效的 BYTERANGE：${value}`)
  }
  return {
    length,
    offset:
      offsetText !== undefined && offsetText !== ''
        ? Number(offsetText)
        : undefined
  }
}

function resolveByteRange(
  range: PendingByteRange,
  url: string,
  lastRangeEnd: Map<string, number>
): ByteRange {
  const offset = range.offset ?? lastRangeEnd.get(url) ?? 0
  return {
    length: range.length,
    offset
  }
}

function resolveUrl(baseUrl: string, value: string): string {
  try {
    return new URL(value, baseUrl).toString()
  } catch {
    throw new UnsupportedManifestError(`无法解析 URL：${value}`)
  }
}

export function normalizeIvHex(value: string): string {
  const hex = value.replace(/^0x/i, '').toLowerCase()
  if (!/^[0-9a-f]+$/.test(hex) || hex.length > 32) {
    throw new UnsupportedManifestError(`无效的 IV：${value}`)
  }
  return hex.padStart(32, '0')
}

export function deriveIvHex(sequence: number): string {
  return BigInt(sequence).toString(16).padStart(32, '0')
}

function toInteger(value: string): number {
  const parsed = Number(value.trim())
  return Number.isFinite(parsed) ? parsed : 0
}

export function titleFromUrl(value: string): string {
  try {
    const url = new URL(value)
    const basename = decodeURIComponent(
      url.pathname.split('/').filter(Boolean).pop() || ''
    )
    const title = basename.replace(/\.(m3u8|m3u)$/i, '')
    return title || url.hostname || 'HLS'
  } catch {
    return 'HLS'
  }
}

function detectContainer(
  segments: ParsedSegment[],
  hasMap: boolean
): MediaContainer {
  if (hasMap) {
    return 'fmp4'
  }
  const extensions = new Set(
    segments
      .map((segment) => {
        try {
          return new URL(segment.url).pathname.split('.').pop()?.toLowerCase()
        } catch {
          return undefined
        }
      })
      .filter(Boolean)
  )
  if (extensions.size === 0) {
    return 'unknown'
  }
  if (extensions.size > 1) {
    return 'mixed'
  }
  const extension = Array.from(extensions)[0]
  if (extension === 'ts') {
    return 'ts'
  }
  if (extension === 'm4s' || extension === 'mp4' || extension === 'm4v') {
    return 'fmp4'
  }
  return 'unknown'
}

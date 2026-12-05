import { randomUUID } from 'node:crypto'
import { ivAfterOverride } from '@shared/iv'
import { pickAudioRendition } from '@shared/selection'
import type {
  FetchResourceRequest,
  FetchResourceResponse,
  HeaderInput,
  InspectRequest,
  InspectResult,
  KeyInfo,
  KeyOverride,
  NetworkMode,
  SegmentInfo,
  SelectMediaRequest,
  SetKeyOverridesRequest,
  VariantInfo
} from '@shared/types'
import {
  describeHttpError,
  fetchKeyBytes,
  fetchResource,
  fetchText,
  HttpError
} from './http'
import {
  parsePlaylist,
  titleFromUrl,
  UnsupportedManifestError
} from './parse'
import type {
  ParsedKey,
  ParsedMasterPlaylist,
  ParsedMediaPlaylist
} from './types'

export class InspectionSession {
  readonly id = randomUUID()
  readonly inputUrl: string
  private finalUrl: string
  private readonly headers: HeaderInput
  private readonly networkMode: NetworkMode
  private master?: ParsedMasterPlaylist
  private media: ParsedMediaPlaylist
  private audio?: ParsedMediaPlaylist
  private selectedVariant?: VariantInfo
  private selectedAudioId: string | null = null
  private readonly keyCache = new Map<string, Buffer>()
  private readonly keyErrors = new Map<string, string>()
  private readonly overrides = new Map<string, KeyOverride>()
  private summary!: InspectResult

  constructor(params: {
    inputUrl: string
    finalUrl: string
    headers: HeaderInput
    networkMode?: NetworkMode
    master?: ParsedMasterPlaylist
    media: ParsedMediaPlaylist
    audio?: ParsedMediaPlaylist
    selectedVariant?: VariantInfo
    selectedAudioId?: string | null
  }) {
    this.inputUrl = params.inputUrl
    this.finalUrl = params.finalUrl
    this.headers = params.headers
    this.networkMode = params.networkMode || 'system'
    this.master = params.master
    this.media = params.media
    this.audio = params.audio
    this.selectedVariant = params.selectedVariant
    this.selectedAudioId = params.selectedAudioId ?? null
  }

  async initialize(): Promise<InspectResult> {
    this.assertVod()
    this.summary = await this.buildSummary()
    return this.summary
  }

  getSummary(): InspectResult {
    return this.summary
  }

  getHeaders(): HeaderInput {
    return this.headers
  }

  getNetworkMode(): NetworkMode {
    return this.networkMode
  }

  getVideoSegments(): SegmentInfo[] {
    return this.summary.segments
  }

  getAudioSegments(): SegmentInfo[] {
    return this.summary.audioSegments
  }

  getKeys(): KeyInfo[] {
    return this.summary.keys
  }

  async selectMedia(request: SelectMediaRequest): Promise<InspectResult> {
    if (!this.master) {
      this.assertVod()
      this.summary = await this.buildSummary()
      return this.summary
    }

    const variantId = request.variantId || this.selectedVariant?.id
    const variant = this.master.variants.find((item) => item.id === variantId)
    if (!variant) {
      throw new Error('选择的 Variant 不存在')
    }
    const audioId =
      request.audioId !== undefined
        ? request.audioId
        : this.selectedAudioId ?? undefined
    const loaded = await loadSelection({
      master: this.master,
      variant,
      audioId,
      headers: this.headers,
      networkMode: this.networkMode
    })
    this.media = loaded.media
    this.audio = loaded.audio
    this.selectedVariant = loaded.variant
    this.selectedAudioId = loaded.selectedAudioId
    this.assertVod()
    this.summary = await this.buildSummary()
    return this.summary
  }

  async setKeyOverrides(
    request: SetKeyOverridesRequest
  ): Promise<InspectResult> {
    this.overrides.clear()
    for (const override of request.overrides) {
      const keyHex = normalizeKeyHex(override.keyHex)
      const ivHex = normalizeOptionalIv(override.ivHex)
      this.overrides.set(override.keyUri, {
        keyUri: override.keyUri,
        keyHex,
        ivHex
      })
    }
    this.summary = await this.buildSummary()
    return this.summary
  }

  async getKeyBuffer(uri: string): Promise<Buffer> {
    const override = this.overrides.get(uri)
    if (override?.keyHex) {
      return Buffer.from(override.keyHex, 'hex')
    }
    const cached = this.keyCache.get(uri)
    if (cached) {
      return cached
    }
    const error = this.keyErrors.get(uri)
    if (error) {
      throw new Error(error)
    }
    const key = await fetchKeyBytes(uri, this.headers, this.networkMode)
    this.keyCache.set(uri, key)
    return key
  }

  async fetchForHls(
    request: FetchResourceRequest
  ): Promise<FetchResourceResponse> {
    const resourceType = request.resourceType || ''

    if (resourceType === 'key') {
      const override = this.overrides.get(request.url)
      if (override?.keyHex) {
        const data = new Uint8Array(Buffer.from(override.keyHex, 'hex'))
        return {
          url: request.url,
          finalUrl: request.url,
          status: 200,
          statusText: 'OK (override)',
          headers: { 'content-type': 'application/octet-stream' },
          data
        }
      }
      const data = await this.getKeyBuffer(request.url)
      return {
        url: request.url,
        finalUrl: request.url,
        status: 200,
        statusText: 'OK',
        headers: { 'content-type': 'application/octet-stream' },
        data: new Uint8Array(data)
      }
    }

    const response = await fetchResource(
      request.url,
      this.headers,
      request.range,
      30_000,
      undefined,
      this.networkMode
    )

    if (
      resourceType === 'manifest' ||
      resourceType === 'level' ||
      resourceType === 'audioTrack'
    ) {
      const text = new TextDecoder('utf-8').decode(response.data)
      const rewritten = this.rewriteIvOverrides(text, response.finalUrl)
      return {
        ...response,
        data: new Uint8Array(Buffer.from(rewritten, 'utf8'))
      }
    }

    return response
  }

  rewriteIvOverrides(text: string, manifestUrl: string): string {
    if (this.overrides.size === 0) {
      return text
    }
    return text
      .split(/\r?\n/)
      .map((line) => {
        if (!line.startsWith('#EXT-X-KEY:')) {
          return line
        }
        const uriMatch = /URI="([^"]+)"/i.exec(line)
        if (!uriMatch) {
          return line
        }
        let resolved: string
        try {
          resolved = new URL(uriMatch[1], manifestUrl).toString()
        } catch {
          return line
        }
        const override = this.overrides.get(resolved)
        if (!override?.ivHex) {
          return line
        }
        if (/IV=0x[0-9a-f]+/i.test(line)) {
          return line.replace(/IV=0x[0-9a-f]+/i, `IV=0x${override.ivHex}`)
        }
        return `${line},IV=0x${override.ivHex}`
      })
      .join('\n')
  }

  private async buildSummary(): Promise<InspectResult> {
    const videoKeys = this.media.keys.map((key) =>
      this.toKeyInfo(key, this.overrides.get(key.uri))
    )
    const audioKeys =
      this.audio?.keys.map((key) =>
        this.toKeyInfo(key, this.overrides.get(key.uri))
      ) ?? []

    await this.hydrateKeys([...this.media.keys, ...(this.audio?.keys ?? [])])
    const keys = [...videoKeys, ...audioKeys].map((key) => {
      const cached = this.keyCache.get(key.uri)
      const error = this.keyErrors.get(key.uri)
      return {
        ...key,
        keyHex: cached?.toString('hex'),
        keyBase64: cached?.toString('base64'),
        error
      }
    })

    const segments = this.applyOverridesToSegments(
      this.media.segments,
      this.media.keys
    )
    const audioSegments = this.audio
      ? this.applyOverridesToSegments(this.audio.segments, this.audio.keys)
      : []

    const warnings = [
      ...(this.master?.warnings ?? []),
      ...this.media.warnings,
      ...(this.audio?.warnings ?? [])
    ]

    return {
      sessionId: this.id,
      inputUrl: this.inputUrl,
      finalUrl: this.finalUrl,
      isMaster: Boolean(this.master),
      title:
        this.master?.title ||
        this.media.title ||
        titleFromUrl(this.inputUrl),
      duration: this.media.duration,
      targetDuration: this.media.targetDuration,
      segmentCount: this.media.segments.length,
      audioSegmentCount: this.audio?.segments.length ?? 0,
      mediaSequence: this.media.mediaSequence,
      encrypted:
        this.media.encrypted || Boolean(this.audio?.encrypted),
      playlistType: this.media.playlistType,
      container: this.media.container,
      hasEndList: this.media.endList,
      variants: this.master?.variants ?? [],
      selectedVariantId: this.selectedVariant?.id ?? null,
      audioRenditions: this.master?.audioRenditions ?? [],
      selectedAudioId: this.selectedAudioId,
      segments,
      audioSegments,
      keys,
      warnings
    }
  }

  private applyOverridesToSegments(
    segments: ParsedMediaPlaylist['segments'],
    keys: ParsedKey[]
  ): SegmentInfo[] {
    const keyMap = new Map(keys.map((key) => [key.id, key]))
    return segments.map((segment) => {
      const key = segment.keyId ? keyMap.get(segment.keyId) : undefined
      const override = key ? this.overrides.get(key.uri) : undefined
      const segmentIv = ivAfterOverride(segment, override?.ivHex)
      return {
        ...segment,
        ...segmentIv,
        map: segment.map
          ? {
              ...segment.map,
              ...ivAfterOverride(segment.map, override?.ivHex)
            }
          : undefined
      }
    })
  }

  private toKeyInfo(key: ParsedKey, override?: KeyOverride): KeyInfo {
    const iv = ivAfterOverride(
      {
        ivHex: key.explicitIvHex,
        ivSource: key.explicitIvHex ? 'explicit' : 'derived'
      },
      override?.ivHex
    )
    return {
      id: key.id,
      scope: key.scope,
      uri: key.uri,
      method: key.method,
      keyFormat: key.keyFormat,
      explicitIvHex: iv.ivHex,
      ivSource: iv.ivSource,
      segmentCount: key.segmentCount,
      overridden: Boolean(override?.keyHex || override?.ivHex)
    }
  }

  private async hydrateKeys(keys: ParsedKey[]): Promise<void> {
    const unique = new Map<string, ParsedKey>()
    for (const key of keys) {
      unique.set(key.uri, key)
    }
    await Promise.all(
      Array.from(unique.values()).map(async (key) => {
        const override = this.overrides.get(key.uri)
        if (this.keyCache.has(key.uri)) {
          return
        }
        if (override?.keyHex) {
          this.keyCache.set(key.uri, Buffer.from(override.keyHex, 'hex'))
          this.keyErrors.delete(key.uri)
          return
        }
        try {
          const bytes = await fetchKeyBytes(
            key.uri,
            this.headers,
            this.networkMode
          )
          this.keyCache.set(key.uri, bytes)
          this.keyErrors.delete(key.uri)
        } catch (error) {
          this.keyErrors.set(
            key.uri,
            error instanceof HttpError
              ? `密钥获取失败：${describeHttpError(error)}`
              : error instanceof Error
                ? error.message
                : '密钥获取失败'
          )
        }
      })
    )
  }

  private assertVod(): void {
    if (!this.media.endList) {
      throw new UnsupportedManifestError(
        '仅支持带 EXT-X-ENDLIST 的 VOD；直播或持续 EVENT 暂不支持'
      )
    }
    if (this.audio && !this.audio.endList) {
      throw new UnsupportedManifestError('音频轨不是已结束的 VOD')
    }
  }
}

export async function createInspection(
  request: InspectRequest
): Promise<{ session: InspectionSession; summary: InspectResult }> {
  validateHttpUrl(request.url)
  const networkMode = request.networkMode || 'system'
  const masterResponse = await fetchText(
    request.url,
    request.headers,
    30_000,
    undefined,
    networkMode
  )
  const parsed = parsePlaylist(masterResponse.text, masterResponse.finalUrl)

  if (parsed.kind === 'master') {
    const variant = [...parsed.variants].sort(
      (left, right) => right.bandwidth - left.bandwidth
    )[0]
    const loaded = await loadSelection({
      master: parsed,
      variant,
      headers: request.headers,
      networkMode
    })
    const session = new InspectionSession({
      inputUrl: request.url,
      finalUrl: masterResponse.finalUrl,
      headers: request.headers,
      networkMode,
      master: parsed,
      media: loaded.media,
      audio: loaded.audio,
      selectedVariant: loaded.variant,
      selectedAudioId: loaded.selectedAudioId
    })
    return {
      session,
      summary: await session.initialize()
    }
  }

  const session = new InspectionSession({
    inputUrl: request.url,
    finalUrl: masterResponse.finalUrl,
    headers: request.headers,
    networkMode,
    media: parsed
  })
  return {
    session,
    summary: await session.initialize()
  }
}

interface LoadedSelection {
  variant: VariantInfo
  media: ParsedMediaPlaylist
  audio?: ParsedMediaPlaylist
  selectedAudioId: string | null
}

async function loadSelection(input: {
  master: ParsedMasterPlaylist
  variant: VariantInfo
  audioId?: string | null
  headers: HeaderInput
  networkMode: NetworkMode
}): Promise<LoadedSelection> {
  const rendition = pickAudioRendition(
    input.master.audioRenditions,
    input.variant.audioGroupId,
    input.audioId
  )
  const [media, audio] = await Promise.all([
    fetchMediaPlaylist(
      input.variant.url,
      input.headers,
      input.networkMode,
      'video',
      'Variant 地址返回了 master playlist'
    ),
    rendition?.url
      ? fetchMediaPlaylist(
          rendition.url,
          input.headers,
          input.networkMode,
          'audio',
          '音频轨地址返回了 master playlist'
        )
      : Promise.resolve(undefined)
  ])
  return {
    variant: input.variant,
    media,
    audio,
    selectedAudioId: rendition?.id ?? null
  }
}

async function fetchMediaPlaylist(
  url: string,
  headers: HeaderInput,
  networkMode: NetworkMode,
  scope: 'video' | 'audio',
  masterError: string
): Promise<ParsedMediaPlaylist> {
  const response = await fetchText(url, headers, 30_000, undefined, networkMode)
  const parsed = parsePlaylist(response.text, response.finalUrl, scope)
  if (parsed.kind !== 'media') {
    throw new UnsupportedManifestError(masterError)
  }
  return parsed
}

export function validateHttpUrl(value: string): void {
  let url: URL
  try {
    url = new URL(value.trim())
  } catch {
    throw new Error('请输入有效的 m3u8 URL')
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error('仅支持 http/https 的 m3u8 URL')
  }
}

export function normalizeKeyHex(value: string | undefined): string | undefined {
  if (!value) {
    return undefined
  }
  const normalized = value.trim().replace(/^0x/i, '').toLowerCase()
  if (!/^[0-9a-f]{32}$/.test(normalized)) {
    throw new Error('密钥必须是 32 位十六进制（16 字节）')
  }
  return normalized
}

export function normalizeOptionalIv(
  value: string | undefined
): string | undefined {
  if (!value) {
    return undefined
  }
  const normalized = value.trim().replace(/^0x/i, '').toLowerCase()
  if (!/^[0-9a-f]{1,32}$/.test(normalized)) {
    throw new Error('IV 必须是 1 到 32 位十六进制')
  }
  return normalized.padStart(32, '0')
}

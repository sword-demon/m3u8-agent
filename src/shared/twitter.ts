import type { NetworkMode } from './types'
import { sanitizeFileName } from './filename'

export type TwitterInspectErrorCode =
  | 'NOT_FOUND'
  | 'BAD_ID'
  | 'EMPTY'
  | 'DELETED'
  | 'UNAVAILABLE'
  | 'NO_VIDEO'
  | 'UNEXPECTED'
  | 'NETWORK'

export class TwitterInspectError extends Error {
  readonly code: TwitterInspectErrorCode

  constructor(code: TwitterInspectErrorCode, message: string) {
    super(message)
    this.name = 'TwitterInspectError'
    this.code = code
  }
}

export interface TwitterAuthor {
  name: string
  screenName: string
  avatarUrl?: string
}

export interface TwitterVideoVariant {
  url: string
  contentType: 'video/mp4'
  bitrate?: number
  width?: number
  height?: number
}

export type TwitterMediaKind = 'video' | 'animated_gif'

export interface TwitterMedia {
  id: string
  kind: TwitterMediaKind
  width?: number
  height?: number
  durationSeconds?: number
  posterUrl?: string
  variants: TwitterVideoVariant[]
  hlsUrl?: string
}

export interface TwitterTweetResult {
  tweetId: string
  inputUrl: string
  text: string
  createdAt?: string
  author: TwitterAuthor
  media: TwitterMedia[]
  warnings: string[]
}

export interface InspectTweetRequest {
  url: string
  networkMode?: NetworkMode
  resolver?: TwitterResolver
}

export type TwitterResolver = 'syndication' | 'fxtwitter'

/**
 * syndication 接口只要求 `User-Agent` 非空；显式给桌面 Chrome UA 以免被拒。
 * 该接口 CORS 只允许 platform.twitter.com，因此请求必须在主进程发起。
 */
export const TWITTER_USER_AGENT =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36'

export const FXTWITTER_USER_AGENT = 'StreamQuay/0.7'

const STATUS_URL_PATTERN =
  /^https?:\/\/(?:www\.|mobile\.)?(?:x|twitter)\.com\/(?:[A-Za-z0-9_]{1,20}|i(?:\/web)?)\/status(?:es)?\/(\d{1,19})(?=[/?#]|$)/i

export function parseTweetStatusUrl(value: string): { tweetId: string } | null {
  const match = STATUS_URL_PATTERN.exec(value.trim())
  if (!match) {
    return null
  }
  return { tweetId: match[1] }
}

export function isTwitterStatusUrl(value: string): boolean {
  return parseTweetStatusUrl(value) !== null
}

/**
 * 社区公式：((Number(id) / 1e15) * Math.PI).toString(36).replace(/(0+|\.)/g, '')。
 * 实测服务端只校验「token 参数非空」——空值返回 `200 {}`，`token=0`、`token=x`
 * 或空格都会返回完整 JSON，所以这里不需要精确算法，只要结果非空。
 */
export function syndicationToken(tweetId: string): string {
  const token = ((Number(tweetId) / 1e15) * Math.PI)
    .toString(36)
    .replace(/(0+|\.)/g, '')
  return token || '1'
}

export function twitterFileName(
  screenName: string,
  tweetId: string,
  height?: number,
  mediaIndex?: number
): string {
  const handle = sanitizeFileName(screenName || 'tweet')
  const heightPart = height ? `_${height}p` : ''
  const indexPart = mediaIndex ? `_${mediaIndex}` : ''
  return `${handle}_${tweetId}${heightPart}${indexPart}.mp4`
}

type JsonRecord = Record<string, unknown>

function asRecord(value: unknown): JsonRecord | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as JsonRecord)
    : null
}

function readString(record: JsonRecord | null, key: string): string | undefined {
  const value = record?.[key]
  return typeof value === 'string' && value ? value : undefined
}

function readNumber(record: JsonRecord | null, key: string): number | undefined {
  const value = record?.[key]
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

function resolutionFromUrl(url: string): { width: number; height: number } | null {
  const match = /\/(\d{2,5})x(\d{2,5})\//.exec(url)
  if (!match) {
    return null
  }
  return { width: Number(match[1]), height: Number(match[2]) }
}

function mapVariants(videoInfo: JsonRecord | null): {
  variants: TwitterVideoVariant[]
  hlsUrl?: string
} {
  const raw = videoInfo?.variants
  const variants: TwitterVideoVariant[] = []
  let hlsUrl: string | undefined

  if (Array.isArray(raw)) {
    for (const item of raw) {
      const variant = asRecord(item)
      const url = readString(variant, 'url')
      if (!variant || !url) {
        continue
      }
      const contentType = readString(variant, 'content_type')
      if (contentType === 'application/x-mpegURL') {
        hlsUrl = hlsUrl || url
        continue
      }
      if (contentType !== 'video/mp4') {
        continue
      }
      const resolution = resolutionFromUrl(url)
      variants.push({
        url,
        contentType: 'video/mp4',
        bitrate: readNumber(variant, 'bitrate'),
        width: resolution?.width,
        height: resolution?.height
      })
    }
  }

  variants.sort(
    (left, right) =>
      (right.height ?? 0) - (left.height ?? 0) ||
      (right.bitrate ?? 0) - (left.bitrate ?? 0)
  )

  return { variants, hlsUrl }
}

function mapMedia(entry: unknown, index: number): TwitterMedia | null {
  const media = asRecord(entry)
  const type = readString(media, 'type')
  if (!media || (type !== 'video' && type !== 'animated_gif')) {
    return null
  }

  const videoInfo = asRecord(media.video_info)
  const { variants, hlsUrl } = mapVariants(videoInfo)
  if (variants.length === 0 && !hlsUrl) {
    return null
  }

  const originalInfo = asRecord(media.original_info)
  const tallest = variants[0]
  const durationMillis = readNumber(videoInfo, 'duration_millis')

  return {
    id: `media-${index + 1}`,
    kind: type,
    width: readNumber(originalInfo, 'width') ?? tallest?.width,
    height: readNumber(originalInfo, 'height') ?? tallest?.height,
    durationSeconds:
      durationMillis !== undefined ? durationMillis / 1000 : undefined,
    posterUrl: readString(media, 'media_url_https'),
    variants,
    hlsUrl
  }
}

function mapMediaList(value: unknown): TwitterMedia[] {
  if (!Array.isArray(value)) {
    return []
  }
  return value
    .map((entry, index) => mapMedia(entry, index))
    .filter((media): media is TwitterMedia => media !== null)
}

/** Map the FxTwitter API v2 status envelope into the app's tweet model. */
export function mapFxTweetResult(
  payload: unknown,
  inputUrl: string
): TwitterTweetResult {
  const envelope = asRecord(payload)
  const status = asRecord(envelope?.status)
  const tweetId = parseTweetStatusUrl(inputUrl)?.tweetId
  if (!tweetId) {
    throw new TwitterInspectError('BAD_ID', '推文 ID 格式不正确（应为 1–19 位数字）')
  }
  if (!envelope || envelope.code !== 200 || !status) {
    const code = readNumber(envelope, 'code')
    if (code === 404) {
      throw new TwitterInspectError('NOT_FOUND', '推文不存在或链接有误')
    }
    if (code === 401 || code === 403) {
      throw new TwitterInspectError('UNAVAILABLE', '推文当前不可公开访问')
    }
    if (envelope?.code === 200 && !status) {
      throw new TwitterInspectError('UNAVAILABLE', '推文当前不可公开访问')
    }
    throw new TwitterInspectError('UNEXPECTED', 'FxTwitter 未返回可识别的推文数据')
  }

  const rawMedia = asRecord(status.media)
  const entries = Array.isArray(rawMedia?.all)
    ? rawMedia.all
    : Array.isArray(rawMedia?.videos)
      ? rawMedia.videos
      : []
  const media = entries.flatMap((entry, index): TwitterMedia[] => {
    const item = asRecord(entry)
    if (!item) {
      return []
    }
    const type = readString(item, 'type')
    if (type !== 'video' && type !== 'gif') {
      return []
    }
    const formats = Array.isArray(item.formats) ? item.formats : []
    const variants = formats.flatMap((format): TwitterVideoVariant[] => {
      const variant = asRecord(format)
      const url = readString(variant, 'url')
      if (!url || readString(variant, 'container') !== 'mp4') {
        return []
      }
      const resolution = resolutionFromUrl(url)
      return [{
        url,
        contentType: 'video/mp4',
        bitrate: readNumber(variant, 'bitrate'),
        width: readNumber(variant, 'width') ?? resolution?.width,
        height: readNumber(variant, 'height') ?? resolution?.height
      }]
    }).sort(
      (left, right) =>
        (right.height ?? 0) - (left.height ?? 0) ||
        (right.bitrate ?? 0) - (left.bitrate ?? 0)
    )
    const mediaUrl = readString(item, 'url')
    if (variants.length === 0 && !mediaUrl) {
      return []
    }
    return [{
      id: readString(item, 'id') ?? `media-${index + 1}`,
      kind: type === 'gif' ? 'animated_gif' : 'video',
      width: readNumber(item, 'width'),
      height: readNumber(item, 'height'),
      durationSeconds: readNumber(item, 'duration'),
      posterUrl: readString(item, 'thumbnail_url'),
      variants,
      hlsUrl: readString(
        formats
          .map((format) => asRecord(format))
        .find((format) => readString(format, 'container') === 'm3u8') ?? null,
        'url'
      )
    }]
  })
  if (media.length === 0) {
    throw new TwitterInspectError('NO_VIDEO', '该推文不包含视频')
  }

  const author = asRecord(status.author)
  return {
    tweetId,
    inputUrl,
    text: readString(status, 'text') ?? '',
    createdAt: readString(status, 'created_at'),
    author: {
      name: readString(author, 'name') ?? '未知作者',
      screenName: readString(author, 'screen_name') ?? 'unknown',
      avatarUrl: readString(author, 'avatar_url')
    },
    media,
    warnings: []
  }
}

/**
 * 严格按此顺序判定，避免把 tombstone / 空响应误判成「没有视频」：
 * 1. 非对象或 `{}` → EMPTY
 * 2. TweetTombstone：有文案 → DELETED，空对象 → UNAVAILABLE
 * 3. `__typename !== 'Tweet'` → UNEXPECTED
 * 4. mediaDetails 无视频 → 回退 quoted_tweet，再没有则 NO_VIDEO
 */
export function mapTweetResult(
  payload: unknown,
  inputUrl: string
): TwitterTweetResult {
  const tweetId =
    parseTweetStatusUrl(inputUrl)?.tweetId ?? undefined
  if (!tweetId) {
    throw new TwitterInspectError('BAD_ID', '推文 ID 格式不正确（应为 1–19 位数字）')
  }

  const body = asRecord(payload)
  if (!body || Object.keys(body).length === 0) {
    throw new TwitterInspectError('EMPTY', '解析失败：接口未返回数据')
  }

  if (body.__typename === 'TweetTombstone') {
    const tombstone = asRecord(body.tombstone)
    const tombstoneText = readString(asRecord(tombstone?.text), 'text')
    if (tombstoneText) {
      throw new TwitterInspectError('DELETED', '推文已被作者删除')
    }
    throw new TwitterInspectError(
      'UNAVAILABLE',
      '内容受保护或含敏感媒体，未登录状态下不可获取'
    )
  }

  if (body.__typename !== 'Tweet') {
    throw new TwitterInspectError('UNEXPECTED', '推文数据格式无法识别')
  }

  const warnings: string[] = []
  let media = mapMediaList(body.mediaDetails)
  if (media.length === 0) {
    // 顶层 video 只镜像 mediaDetails[0]，所以只回退引用推文的完整媒体列表。
    const quoted = mapMediaList(asRecord(body.quoted_tweet)?.mediaDetails)
    if (quoted.length > 0) {
      media = quoted
      warnings.push('视频位于引用推文中')
    }
  }

  if (media.length === 0) {
    throw new TwitterInspectError('NO_VIDEO', '该推文不包含视频')
  }

  const user = asRecord(body.user)

  return {
    tweetId,
    inputUrl,
    text: readString(body, 'text') ?? '',
    createdAt: readString(body, 'created_at'),
    author: {
      name: readString(user, 'name') ?? '未知作者',
      screenName: readString(user, 'screen_name') ?? 'unknown',
      avatarUrl: readString(user, 'profile_image_url_https')
    },
    media,
    warnings
  }
}

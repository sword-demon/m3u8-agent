import {
  DOUYIN_USER_AGENT,
  douyinPlayUrl,
  douyinSharePageUrl,
  parseDouyinShare,
  type DouyinVideoDetails
} from '@shared/douyin'
import type { NetworkMode } from '@shared/types'
import { fetchStream } from '../hls/http'

const PAGE_TIMEOUT_MS = 15_000
const AWEME_ID = /^[0-9]{19}$/
const ROUTER_DATA_MARKER = 'window._ROUTER_DATA'

export interface DouyinInspection extends DouyinVideoDetails {
  awemeId: string
  videoUrl: string
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function asString(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function isTimeoutError(error: unknown): boolean {
  return error instanceof Error && error.name === 'TimeoutError'
}

function extractPlayUrl(video: unknown): string | null {
  if (!isRecord(video) || !isRecord(video.play_addr)) {
    return null
  }
  const playAddr = video.play_addr
  const uri = asString(playAddr.uri)
  if (uri) {
    return douyinPlayUrl(uri)
  }
  const urlList = playAddr.url_list
  if (!Array.isArray(urlList)) {
    return null
  }
  for (const value of urlList) {
    const candidate = asString(value)
    const url = URL.parse(candidate)
    if (url && (url.protocol === 'https:' || url.protocol === 'http:')) {
      return url.href
    }
  }
  return null
}

export function parseDouyinSharePage(
  html: string,
  expectedAwemeId?: string
): DouyinInspection {
  const marker = html.indexOf(ROUTER_DATA_MARKER)
  const scriptEnd = marker >= 0 ? html.indexOf('</script>', marker) : -1
  if (marker < 0 || scriptEnd < 0) {
    throw new Error('无法解析抖音分享页数据')
  }
  let raw = html.slice(marker + ROUTER_DATA_MARKER.length, scriptEnd).trim()
  if (!raw.startsWith('=')) {
    throw new Error('无法解析抖音分享页数据')
  }
  raw = raw.slice(1).trim().replace(/;$/, '').trim()
  let payload: unknown
  try {
    payload = JSON.parse(raw)
  } catch {
    throw new Error('无法解析抖音分享页数据')
  }
  const loaderData = isRecord(payload) && isRecord(payload.loaderData) ? payload.loaderData : null
  const page = loaderData?.['video_(id)/page']
  const videoInfo = isRecord(page) && isRecord(page.videoInfoRes) ? page.videoInfoRes : null
  const itemList = videoInfo && Array.isArray(videoInfo.item_list) ? videoInfo.item_list : []
  const filterList = videoInfo && Array.isArray(videoInfo.filter_list) ? videoInfo.filter_list : []
  const item = itemList[0]
  if (filterList.length > 0 || !isRecord(item)) {
    throw new Error('抖音视频不存在或已被删除')
  }
  if (Array.isArray(item.images) && item.images.length > 0) {
    throw new Error('暂不支持抖音图集作品')
  }
  const awemeId = typeof item.aweme_id === 'string'
    ? item.aweme_id
    : typeof item.aweme_id === 'number' ? String(item.aweme_id) : ''
  if (!AWEME_ID.test(awemeId)) {
    throw new Error('抖音分享页作品信息无效')
  }
  if (expectedAwemeId !== undefined && awemeId !== expectedAwemeId) {
    throw new Error('抖音分享页作品信息不匹配')
  }
  const videoUrl = extractPlayUrl(item.video)
  if (!videoUrl) {
    throw new Error('未找到可下载的抖音视频地址')
  }
  return {
    awemeId,
    title: asString(item.desc),
    author: isRecord(item.author) ? asString(item.author.nickname) : '',
    videoUrl
  }
}

async function fetchHtml(
  url: string,
  label: string,
  networkMode: NetworkMode,
  signal: AbortSignal
): Promise<Response> {
  const timeout = AbortSignal.timeout(PAGE_TIMEOUT_MS)
  let response: Response
  try {
    response = await fetchStream(url, {
      method: 'GET',
      headers: {
        Accept: 'text/html,application/xhtml+xml',
        'Accept-Language': 'zh-CN,zh;q=0.9',
        'User-Agent': DOUYIN_USER_AGENT
      },
      redirect: 'follow',
      signal: AbortSignal.any([signal, timeout])
    }, networkMode)
  } catch (error) {
    if (signal.aborted) {
      throw error
    }
    throw new Error(timeout.aborted || isTimeoutError(error) ? `${label}请求超时` : `${label}网络请求失败`)
  }
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined)
    throw new Error(`${label}请求失败（HTTP ${response.status}）`)
  }
  return response
}

export async function inspectDouyin(
  shareUrl: string,
  networkMode: NetworkMode = 'system',
  signal: AbortSignal
): Promise<DouyinInspection> {
  const target = parseDouyinShare(shareUrl)
  if (!target || target.kind === 'unsupported') {
    throw new Error('无效的抖音分享链接')
  }
  let awemeId: string
  if (target.kind === 'video') {
    awemeId = target.awemeId
  } else {
    const response = await fetchHtml(target.shortUrl, '抖音短链接', networkMode, signal)
    const resolved = parseDouyinShare(response.url)
    await response.body?.cancel().catch(() => undefined)
    if (!resolved || resolved.kind !== 'video') {
      throw new Error('该抖音链接不是视频，请粘贴抖音视频分享链接')
    }
    awemeId = resolved.awemeId
  }
  const page = await fetchHtml(douyinSharePageUrl(awemeId), '抖音分享页', networkMode, signal)
  let html: string
  try {
    html = await page.text()
  } catch (error) {
    if (signal.aborted) {
      throw error
    }
    throw new Error(isTimeoutError(error) ? '抖音分享页请求超时' : '抖音分享页读取失败')
  }
  return parseDouyinSharePage(html, awemeId)
}

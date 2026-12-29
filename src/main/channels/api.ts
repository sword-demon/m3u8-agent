import { randomBytes } from 'node:crypto'
import {
  CHANNELS_USER_AGENT,
  channelsShareUrl,
  type ChannelsResolver,
  type ChannelsVideoDetails
} from '@shared/channels'
import type { NetworkMode } from '@shared/types'
import { fetchStream } from '../hls/http'

const YUANBAO_ORIGIN = 'https://yuanbao.tencent.com'
const CHANNELS_ORIGIN = 'https://channels.weixin.qq.com'
const MTOTECH_ORIGIN = 'https://v.mtotech.com'

const LOGIN_EXPIRED = '元宝登录态已失效，请重新登录并更新「请求头」中的元宝 Cookie'
let yuanbaoSession: { cookie: string; userId: string } | undefined

export function setYuanbaoCookie(value: string): void {
  if (typeof value !== 'string' || /[^\x20-\x7e]/.test(value)) {
    throw new Error('请粘贴单行元宝 Cookie 请求头')
  }
  const cookie = value.trim().replace(/^Cookie:\s*/i, '')
  if (!cookie) {
    yuanbaoSession = undefined
    return
  }
  const userId = /(?:^|;\s*)hy_user=([^;\s]+)/.exec(cookie)?.[1]
  if (!userId || !/(?:^|;\s*)hy_token=[^;\s]+/.test(cookie)) {
    throw new Error('元宝 Cookie 缺少 hy_user 或 hy_token，请复制完整的 Cookie 请求头')
  }
  yuanbaoSession = { cookie, userId }
}

interface YuanbaoResponse {
  code?: string | number
  error?: { code?: string | number }
  data?: { playable_url?: string; wx_export_id?: string }
}

interface FeedResponse {
  errCode?: string | number
  data?: {
    errMsg?: { type?: number; title?: string }
    authorInfo?: { nickname?: string }
    feedInfo?: {
      description?: string
      h264VideoInfo?: { videoUrl?: string }
      h265VideoInfo?: { videoUrl?: string }
      videoUrl?: string
    }
  }
}

interface MtotechResponse {
  ok?: boolean
  data?: {
    h264_url?: string
    h265_url?: string
    author?: string
    description?: string
  }
}

async function postJson<T>(
  url: URL,
  body: object,
  headers: Record<string, string>,
  networkMode: NetworkMode,
  signal: AbortSignal
): Promise<T | null> {
  const timeout = AbortSignal.timeout(20_000)
  const provider = url.origin === MTOTECH_ORIGIN ? '第三方解析（v.mtotech.com）'
    : url.origin === YUANBAO_ORIGIN ? '元宝' : '视频号预览'
  let response: Response
  try {
    response = await fetchStream(url.href, {
      method: 'POST',
      headers: {
        Accept: 'application/json, text/plain, */*',
        'Accept-Language': 'zh-CN,zh;q=0.9',
        'Content-Type': 'application/json',
        'User-Agent': CHANNELS_USER_AGENT,
        ...headers
      },
      body: JSON.stringify(body),
      redirect: 'manual',
      signal: AbortSignal.any([signal, timeout])
    }, networkMode)
  } catch {
    throw new Error(timeout.aborted ? `${provider}请求超时` : `${provider}网络请求失败`)
  }
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined)
    const redirected = response.type === 'opaqueredirect' || (response.status >= 300 && response.status < 400)
    if (url.origin === YUANBAO_ORIGIN && (redirected || response.status === 401 || response.status === 403)) {
      throw new Error(LOGIN_EXPIRED)
    }
    throw new Error(`${provider}请求失败（HTTP ${response.status}）`)
  }
  try {
    return await response.json() as T | null
  } catch {
    throw new Error(`${provider}未返回有效的 JSON`)
  }
}

export type ChannelsInspection = ChannelsVideoDetails & { videoUrl: string }

async function inspectMtotech(
  id: string,
  networkMode: NetworkMode,
  signal: AbortSignal
): Promise<ChannelsInspection> {
  const response = await postJson<MtotechResponse>(
    new URL('/api/resolve', MTOTECH_ORIGIN),
    { url: channelsShareUrl(id) },
    {},
    networkMode,
    signal
  )
  const data = response?.data
  const videoUrl = [data?.h264_url, data?.h265_url]
    .map((value) => typeof value === 'string' ? URL.parse(value) : null)
    .find((url) => url?.origin === 'https://finder.video.qq.com' && !url.username && !url.password)
  if (response?.ok !== true || !videoUrl) {
    throw new Error('第三方解析（v.mtotech.com）未返回可下载的视频，可改用元宝重新提交')
  }
  return {
    title: typeof data?.description === 'string' ? data.description.trim() : '',
    author: typeof data?.author === 'string' ? data.author.trim() : '',
    videoUrl: videoUrl.href
  }
}

export async function inspectChannels(
  id: string,
  networkMode: NetworkMode = 'system',
  signal: AbortSignal,
  resolver: ChannelsResolver = 'yuanbao'
): Promise<ChannelsInspection> {
  if (resolver === 'mtotech') {
    return inspectMtotech(id, networkMode, signal)
  }
  if (!yuanbaoSession) {
    throw new Error('请先登录元宝网页端，并在「请求头」中填写元宝 Cookie')
  }
  const { cookie, userId } = yuanbaoSession
  const parsed = await postJson<YuanbaoResponse>(
    new URL('/api/weixin/get_parse_result', YUANBAO_ORIGIN),
    { type: 'video_channel_url', url: channelsShareUrl(id), scene: 1 },
    {
      Cookie: cookie,
      Origin: YUANBAO_ORIGIN,
      Referer: `${YUANBAO_ORIGIN}/`,
      'X-Requested-With': 'XMLHttpRequest',
      'X-Source': 'web',
      'X-Platform': 'mac',
      'X-Language': 'zh-CN',
      'X-Id': userId,
      'T-Userid': userId
    },
    networkMode,
    signal
  )
  if (['20000', '401', '1001', '20036'].includes(String(parsed?.error?.code || parsed?.code))) {
    throw new Error(LOGIN_EXPIRED)
  }
  const playableUrl = parsed?.data?.playable_url
  const playable = typeof playableUrl === 'string' ? URL.parse(playableUrl) : null
  const token = playable?.searchParams.get('token')
  const exportId = playable?.searchParams.get('eid') || parsed?.data?.wx_export_id
  if (!token || !exportId || playable?.origin !== CHANNELS_ORIGIN) {
    throw new Error('元宝未返回可播放的视频，这条分享可能已失效或为图文动态')
  }

  const page = new URL('/finder-preview/pages/feed', CHANNELS_ORIGIN)
  const api = new URL('/finder-preview/api/feed/get_feed_info', CHANNELS_ORIGIN)
  api.searchParams.set('_rid', `${Math.floor(Date.now() / 1000).toString(16)}-${randomBytes(4).toString('hex')}`)
  api.searchParams.set('_pageUrl', page.href)
  page.search = new URLSearchParams({
    entry_card_type: '48',
    comment_scene: '39',
    appid: '0',
    token,
    entry_scene: '0',
    eid: exportId
  }).toString()
  const feed = await postJson<FeedResponse>(
    api,
    { baseReq: { generalToken: token }, exportId },
    { Origin: CHANNELS_ORIGIN, Referer: page.href },
    networkMode,
    signal
  )
  if (!feed || String(feed.errCode) !== '0') {
    throw new Error('视频号预览失败，分享链接或访问凭据可能已失效')
  }
  const info = feed.data?.feedInfo
  const notice = feed.data?.errMsg
  const videoUrl = [info?.h264VideoInfo?.videoUrl, info?.h265VideoInfo?.videoUrl, info?.videoUrl]
    .map((value) => typeof value === 'string' ? URL.parse(value) : null)
    .find((url) =>
      url?.protocol === 'https:' && url.hostname.endsWith('.qq.com') &&
      !url.port && !url.username && !url.password
    )
  if (notice?.type || notice?.title || !videoUrl) {
    throw new Error('该分享没有可下载的视频，可能已删除、限制访问或为图文动态')
  }
  return {
    title: typeof info?.description === 'string' ? info.description.trim() : '',
    author: typeof feed.data?.authorInfo?.nickname === 'string' ? feed.data.authorInfo.nickname.trim() : '',
    videoUrl: videoUrl.href
  }
}

import {
  TWITTER_USER_AGENT,
  FXTWITTER_USER_AGENT,
  TwitterInspectError,
  mapFxTweetResult,
  mapTweetResult,
  parseTweetStatusUrl,
  syndicationToken,
  type InspectTweetRequest,
  type TwitterTweetResult
} from '@shared/twitter'
import { HttpError, fetchResource, fetchStream } from '../hls/http'

const DEFAULT_API_BASE = 'https://cdn.syndication.twimg.com'

/**
 * 仅 e2e（`M3U8_AGENT_E2E=1`）允许用本地 fixture 覆盖接口地址；
 * 正常打包运行时始终请求官方 syndication CDN。
 */
function apiBase(): string {
  const override =
    process.env.M3U8_AGENT_E2E === '1'
      ? process.env.M3U8_AGENT_TWITTER_API_BASE
      : undefined
  const base = override || DEFAULT_API_BASE
  return base.replace(/\/+$/, '')
}

export function buildTweetResultUrl(tweetId: string): string {
  const params = new URLSearchParams({
    id: tweetId,
    lang: 'en',
    token: syndicationToken(tweetId)
  })
  return `${apiBase()}/tweet-result?${params.toString()}`
}

const DEFAULT_FXTWITTER_API_BASE = 'https://api.fxtwitter.com'

function fxTwitterApiBase(): string {
  const override =
    process.env.M3U8_AGENT_E2E === '1'
      ? process.env.M3U8_AGENT_FXTWITTER_API_BASE
      : undefined
  return (override || DEFAULT_FXTWITTER_API_BASE).replace(/\/+$/, '')
}

export function buildFxTweetResultUrl(tweetId: string): string {
  return `${fxTwitterApiBase()}/2/status/${encodeURIComponent(tweetId)}`
}

/**
 * 必须在主进程发起。两种解析方式都不设置 Cookie，服务端也不要求登录。
 */
export async function inspectTweet(
  request: InspectTweetRequest
): Promise<TwitterTweetResult> {
  const parsed = parseTweetStatusUrl(request.url)
  if (!parsed) {
    throw new TwitterInspectError(
      'BAD_ID',
      '推文 ID 格式不正确（应为 1–19 位数字）'
    )
  }
  if (request.resolver === 'fxtwitter') {
    return inspectFxTweet(parsed.tweetId, request.url, request.networkMode)
  }

  let response
  try {
    response = await fetchResource(
      buildTweetResultUrl(parsed.tweetId),
      { userAgent: TWITTER_USER_AGENT },
      undefined,
      20_000,
      undefined,
      request.networkMode ?? 'system',
      'application/json'
    )
  } catch (error) {
    if (error instanceof HttpError) {
      if (error.status === 404) {
        throw new TwitterInspectError('NOT_FOUND', '推文不存在或链接有误')
      }
      if (error.status === 400) {
        throw new TwitterInspectError(
          'BAD_ID',
          '推文 ID 格式不正确（应为 1–19 位数字）'
        )
      }
    }
    throw new TwitterInspectError(
      'NETWORK',
      error instanceof Error ? error.message : '网络错误，请重试'
    )
  }

  let payload: unknown
  try {
    payload = JSON.parse(new TextDecoder('utf-8').decode(response.data))
  } catch {
    throw new TwitterInspectError('EMPTY', '解析失败：接口未返回数据')
  }

  return mapTweetResult(payload, request.url)
}

async function inspectFxTweet(
  tweetId: string,
  inputUrl: string,
  networkMode: InspectTweetRequest['networkMode']
): Promise<TwitterTweetResult> {
  let response: Response
  try {
    response = await fetchStream(
      buildFxTweetResultUrl(tweetId),
      {
        method: 'GET',
        headers: {
          Accept: 'application/json',
          'User-Agent': FXTWITTER_USER_AGENT
        },
        redirect: 'follow'
      },
      networkMode ?? 'system'
    )
    if (!response.ok) {
      throw new HttpError(response.status, response.url)
    }
  } catch (error) {
    if (error instanceof HttpError) {
      if (error.status === 404) {
        throw new TwitterInspectError('NOT_FOUND', '推文不存在或链接有误')
      }
      if (error.status === 401 || error.status === 403) {
        throw new TwitterInspectError('UNAVAILABLE', '推文当前不可公开访问')
      }
      if (error.status === 400) {
        throw new TwitterInspectError(
          'BAD_ID',
          '推文 ID 格式不正确（应为 1–19 位数字）'
        )
      }
    }
    throw new TwitterInspectError(
      'NETWORK',
      error instanceof Error ? error.message : '网络错误，请重试'
    )
  }

  let payload: unknown
  try {
    payload = await response.json()
  } catch {
    throw new TwitterInspectError('EMPTY', 'FxTwitter 接口未返回有效 JSON')
  }
  return mapFxTweetResult(payload, inputUrl)
}

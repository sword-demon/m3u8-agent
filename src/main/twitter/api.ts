import {
  TWITTER_USER_AGENT,
  TwitterInspectError,
  mapTweetResult,
  parseTweetStatusUrl,
  syndicationToken,
  type InspectTweetRequest,
  type TwitterTweetResult
} from '@shared/twitter'
import { HttpError, fetchResource } from '../hls/http'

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

/**
 * 必须在主进程发起：该接口的 CORS 只允许 platform.twitter.com。
 * 不设置 Referer / Origin / Cookie，服务端也不要求登录。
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

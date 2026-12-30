export interface DouyinVideoDetails {
  title: string
  author: string
}

export type DouyinShareTarget =
  | { kind: 'video'; awemeId: string }
  | { kind: 'short'; shortUrl: string }
  | { kind: 'unsupported' }

export const DOUYIN_USER_AGENT =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.2 Mobile/15E148 Safari/604.1'

const AWEME_ID = /^[0-9]{19}$/
const SHORT_CODE = /^[A-Za-z0-9_-]{1,32}$/

function isDouyinHost(hostname: string): boolean {
  return (
    hostname === 'douyin.com' ||
    hostname.endsWith('.douyin.com') ||
    hostname === 'iesdouyin.com' ||
    hostname.endsWith('.iesdouyin.com')
  )
}

export function parseDouyinShare(input: string): DouyinShareTarget | null {
  for (const [candidate] of input.matchAll(/https?:\/\/[^\s\x7f-\uffff<>"']+/gi)) {
    const url = URL.parse(candidate.replace(/[),.!]+$/, ''))
    if (!url || url.port || url.username || url.password) {
      continue
    }
    if (!isDouyinHost(url.hostname)) {
      continue
    }
    if (url.hostname === 'v.douyin.com') {
      const code = /^\/([A-Za-z0-9_-]+)\/?$/.exec(url.pathname)?.[1]
      return code && SHORT_CODE.test(code)
        ? { kind: 'short', shortUrl: `https://v.douyin.com/${code}/` }
        : { kind: 'unsupported' }
    }
    if (url.hostname === 'www.douyin.com' || url.hostname === 'douyin.com') {
      const awemeId = /^\/video\/([0-9]{19})\/?$/.exec(url.pathname)?.[1]
      return awemeId ? { kind: 'video', awemeId } : { kind: 'unsupported' }
    }
    if (url.hostname === 'www.iesdouyin.com' || url.hostname === 'iesdouyin.com') {
      const awemeId = /^\/share\/video\/([0-9]{19})\/?$/.exec(url.pathname)?.[1]
      return awemeId ? { kind: 'video', awemeId } : { kind: 'unsupported' }
    }
    return { kind: 'unsupported' }
  }
  return null
}

export function isDouyinLink(input: string): boolean {
  return parseDouyinShare(input) !== null
}

export function douyinVideoUrl(awemeId: string): string {
  return `https://www.douyin.com/video/${awemeId}`
}

export function douyinSharePageUrl(awemeId: string): string {
  return `https://www.iesdouyin.com/share/video/${awemeId}/`
}

export function douyinPlayUrl(uri: string): string {
  return `https://www.douyin.com/aweme/v1/play/?video_id=${encodeURIComponent(uri)}&ratio=default`
}

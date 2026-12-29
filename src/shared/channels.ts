export interface ChannelsVideoDetails {
  title: string
  author: string
}

export type ChannelsResolver = 'yuanbao' | 'mtotech'

export const CHANNELS_REFERER = 'https://channels.weixin.qq.com/'
export const CHANNELS_USER_AGENT =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

const SHORT_ID = /^[A-Za-z0-9_-]{1,64}$/

export function parseChannelsShare(input: string): string | null {
  for (const [candidate] of input.matchAll(/https?:\/\/[^\s\x7f-\uffff<>"']+/gi)) {
    const url = URL.parse(candidate.replace(/[),.!]+$/, ''))
    if (!url || url.port || url.username || url.password) {
      continue
    }
    let id: string | null | undefined
    if (url.hostname === 'weixin.qq.com') {
      id = /^\/sph\/([^/]+)\/?$/.exec(url.pathname)?.[1]
    } else if (
      url.hostname === 'channels.weixin.qq.com' &&
      url.pathname === '/finder-preview/pages/sph'
    ) {
      id = url.searchParams.get('id')
    }
    if (id && SHORT_ID.test(id)) {
      return id
    }
  }
  return null
}

export function channelsShareUrl(id: string): string {
  return `https://weixin.qq.com/sph/${id}`
}

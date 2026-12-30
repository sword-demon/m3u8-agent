import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  DOUYIN_USER_AGENT,
  douyinPlayUrl,
  douyinSharePageUrl,
  douyinVideoUrl,
  isDouyinLink,
  parseDouyinShare
} from '@shared/douyin'
import { inspectDouyin, parseDouyinSharePage } from '../src/main/douyin/api'
import { fetchStream } from '../src/main/hls/http'

vi.mock('../src/main/hls/http', async (importOriginal) => ({
  ...await importOriginal<typeof import('../src/main/hls/http')>(),
  fetchStream: vi.fn()
}))

const fetchMock = vi.mocked(fetchStream)
const signal = new AbortController().signal
const awemeId = '7717680352180866358'
const videoUri = 'v0200fg10000dcdbapnog65qv2tql1vg'
const shortUrl = 'https://v.douyin.com/TLZTzXm2Gas/'
const sharePageUrl = `https://www.iesdouyin.com/share/video/${awemeId}/`

function pageResponse(html: string, status = 200): Response {
  return new Response(html, { status })
}

function shareItem(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    aweme_id: awemeId,
    desc: ' 测试抖音视频 ',
    author: { nickname: ' 测试作者 ' },
    images: null,
    video: {
      play_addr: {
        uri: videoUri,
        url_list: [`https://aweme.snssdk.com/aweme/v1/playwm/?video_id=${videoUri}&ratio=720p&line=0`]
      }
    },
    ...overrides
  }
}

function shareHtml(item: Record<string, unknown> | null = shareItem()): string {
  const payload = {
    loaderData: {
      'video_(id)/page': {
        videoInfoRes: {
          item_list: item ? [item] : [],
          filter_list: []
        }
      }
    }
  }
  return `<html><body><script>window._ROUTER_DATA = ${JSON.stringify(payload)}</script></body></html>`
}

afterEach(() => {
  fetchMock.mockReset()
})

describe('抖音分享链接', () => {
  it('识别视频链接、分享页链接与短链，并拒绝伪造域名和无效路径', () => {
    expect(parseDouyinShare(`分享 https://www.douyin.com/video/${awemeId}?foo=1&bar=2。请看`))
      .toEqual({ kind: 'video', awemeId })
    expect(parseDouyinShare(`https://www.iesdouyin.com/share/video/${awemeId}/?region=CN`))
      .toEqual({ kind: 'video', awemeId })
    expect(parseDouyinShare(`https://douyin.com/video/${awemeId}`)).toEqual({ kind: 'video', awemeId })
    expect(parseDouyinShare(`复制打开抖音 ${shortUrl} 看看`)).toEqual({ kind: 'short', shortUrl })
    expect(parseDouyinShare('https://www.douyin.com/user/MS4wLjABAAAA')).toEqual({ kind: 'unsupported' })
    expect(parseDouyinShare('https://www.douyin.com/video/123')).toEqual({ kind: 'unsupported' })
    expect(parseDouyinShare('https://v.douyin.com/')).toEqual({ kind: 'unsupported' })
    expect(parseDouyinShare(`https://www.douyin.com.example.org/video/${awemeId}`)).toBeNull()
    expect(parseDouyinShare(`https://evil-douyin.com/video/${awemeId}`)).toBeNull()
    expect(parseDouyinShare(`https://example.org/?next=https://www.douyin.com/video/${awemeId}`)).toBeNull()
    expect(parseDouyinShare('没有链接')).toBeNull()
    expect(parseDouyinShare(`https://www.douyin.com/video/${awemeId}/`)).toEqual({ kind: 'video', awemeId })
    expect(isDouyinLink(`https://www.douyin.com/video/${awemeId}`)).toBe(true)
    expect(isDouyinLink('https://weixin.qq.com/sph/abc_123')).toBe(false)
  })

  it('拒绝带 URL 用户信息或非默认端口的抖音链接', () => {
    for (const authority of ['fixture@www.douyin.com', ':fixture@www.douyin.com', 'www.douyin.com:8443']) {
      expect(parseDouyinShare(`https://${authority}/video/${awemeId}`)).toBeNull()
    }
    expect(parseDouyinShare(`https://www.douyin.com:443/video/${awemeId}`)).toEqual({ kind: 'video', awemeId })
  })

  it('生成规范化的视频地址、分享页地址与原画直链', () => {
    expect(douyinVideoUrl(awemeId)).toBe(`https://www.douyin.com/video/${awemeId}`)
    expect(douyinSharePageUrl(awemeId)).toBe(sharePageUrl)
    expect(douyinPlayUrl(videoUri))
      .toBe(`https://www.douyin.com/aweme/v1/play/?video_id=${videoUri}&ratio=default`)
  })
})

describe('抖音分享页解析', () => {
  it('从 _ROUTER_DATA 提取作品信息与原画播放地址', () => {
    expect(parseDouyinSharePage(shareHtml(), awemeId)).toEqual({
      awemeId,
      title: '测试抖音视频',
      author: '测试作者',
      videoUrl: `https://www.douyin.com/aweme/v1/play/?video_id=${videoUri}&ratio=default`
    })
  })

  it('缺少 uri 时回退到 play_addr.url_list', () => {
    const html = shareHtml(shareItem({
      video: { play_addr: { uri: '', url_list: ['https://aweme.snssdk.com/aweme/v1/play/?video_id=fallback'] } }
    }))
    expect(parseDouyinSharePage(html)).toMatchObject({
      title: '测试抖音视频',
      author: '测试作者',
      videoUrl: 'https://aweme.snssdk.com/aweme/v1/play/?video_id=fallback'
    })
  })

  it('分类型报告页面错误', () => {
    expect(() => parseDouyinSharePage('<html></html>')).toThrow('无法解析抖音分享页数据')
    expect(() => parseDouyinSharePage('<script>window._ROUTER_DATA = {broken}</script>')).toThrow('无法解析抖音分享页数据')
    expect(() => parseDouyinSharePage(
      '<script>window._ROUTER_DATA = {"loaderData":{"user_(id)/page":{}}}</script>'
    )).toThrow('不是视频')
    expect(() => parseDouyinSharePage(shareHtml(null))).toThrow('抖音视频不存在或已被删除')
    expect(() => parseDouyinSharePage(shareHtml(shareItem({ images: [{ url: 'https://img.invalid/a.jpg' }] }))))
      .toThrow('暂不支持抖音图集作品')
    expect(() => parseDouyinSharePage(shareHtml(shareItem({ aweme_id: '123' })))).toThrow('作品信息无效')
    expect(() => parseDouyinSharePage(shareHtml(), '7717680352180866359')).toThrow('作品信息不匹配')
    expect(() => parseDouyinSharePage(shareHtml(shareItem({ video: { play_addr: { uri: '', url_list: [] } } }))))
      .toThrow('未找到可下载的抖音视频地址')
  })
})

describe('抖音解析请求', () => {
  it('直接对分享页发起无 Cookie 的移动端请求', async () => {
    fetchMock.mockResolvedValueOnce(pageResponse(shareHtml()))

    await expect(inspectDouyin(`https://www.douyin.com/video/${awemeId}?from=share`, 'direct', signal))
      .resolves.toEqual({
        awemeId,
        title: '测试抖音视频',
        author: '测试作者',
        videoUrl: `https://www.douyin.com/aweme/v1/play/?video_id=${videoUri}&ratio=default`
      })

    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init, mode] = fetchMock.mock.calls[0]
    expect(url).toBe(sharePageUrl)
    expect(init.method).toBe('GET')
    expect(init.redirect).toBe('follow')
    expect(init.signal).toBeInstanceOf(AbortSignal)
    const headers = new Headers(init.headers)
    expect(headers.get('user-agent')).toBe(DOUYIN_USER_AGENT)
    expect(headers.has('cookie')).toBe(false)
    expect(headers.has('authorization')).toBe(false)
    expect(mode).toBe('direct')
  })

  it('短链只请求一次，直接解析跳转后的分享页 HTML', async () => {
    fetchMock.mockResolvedValueOnce(pageResponse(shareHtml()))

    await expect(inspectDouyin(shortUrl, 'system', signal)).resolves.toMatchObject({ awemeId })
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([shortUrl])
  })

  it('拒绝指向用户页面的短链', async () => {
    fetchMock.mockResolvedValueOnce(pageResponse('<html><body>profile</body></html>'))

    await expect(inspectDouyin(shortUrl, 'system', signal)).rejects.toThrow('不是视频')
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('拒绝不支持的链接、非 2xx 响应与超时', async () => {
    await expect(inspectDouyin('https://www.douyin.com/user/MS4wLjABAAAA', 'system', signal))
      .rejects.toThrow('无效的抖音分享链接')
    expect(fetchMock).not.toHaveBeenCalled()

    fetchMock.mockResolvedValueOnce(pageResponse('', 404))
    await expect(inspectDouyin(`https://www.douyin.com/video/${awemeId}`, 'system', signal))
      .rejects.toThrow('抖音分享页请求失败（HTTP 404）')

    fetchMock.mockRejectedValueOnce(Object.assign(new Error('timeout'), { name: 'TimeoutError' }))
    await expect(inspectDouyin(shortUrl, 'system', signal)).rejects.toThrow('抖音短链接请求超时')

    const broken = new Response(
      new ReadableStream({
        pull(controller) {
          controller.error(Object.assign(new Error('timeout'), { name: 'TimeoutError' }))
        }
      }),
      { status: 200 }
    )
    fetchMock.mockResolvedValueOnce(broken)
    await expect(inspectDouyin(`https://www.douyin.com/video/${awemeId}`, 'system', signal))
      .rejects.toThrow('抖音分享页请求超时')

    fetchMock.mockResolvedValueOnce(new Response(
      new ReadableStream({
        pull(controller) {
          controller.error(Object.assign(new Error('timeout'), { name: 'TimeoutError' }))
        }
      }),
      { status: 200 }
    ))
    await expect(inspectDouyin(shortUrl, 'system', signal)).rejects.toThrow('抖音短链接请求超时')
  })
})

import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CHANNELS_REFERER, CHANNELS_USER_AGENT, parseChannelsShare } from '@shared/channels'
import { inspectChannels, setYuanbaoCookie } from '../src/main/channels/api'
import { DirectDownloadJob } from '../src/main/download/direct'
import { verifyMp4Video } from '../src/main/download/ffmpeg'
import { fetchStream } from '../src/main/hls/http'

vi.mock('../src/main/hls/http', async (importOriginal) => ({
  ...await importOriginal<typeof import('../src/main/hls/http')>(),
  fetchStream: vi.fn()
}))
vi.mock('../src/main/download/ffmpeg', () => ({ verifyMp4Video: vi.fn() }))

const fetchMock = vi.mocked(fetchStream)
const cookie = 'hy_user=test-user; hy_token=test-session'
const signal = new AbortController().signal
const playbackPage = new URL('https://channels.weixin.qq.com/finder-preview/pages/feed')
playbackPage.searchParams.set('token', 'fixture')
const signResponse = () => Response.json({ data: {
  playable_url: playbackPage.href,
  wx_export_id: 'test-export'
} })

afterEach(() => {
  fetchMock.mockReset()
  vi.mocked(verifyMp4Video).mockReset()
  setYuanbaoCookie('')
})

describe('视频号分享链接', () => {
  it('从分享文字或预览页识别短码，并校验链接域名和路径', () => {
    expect(parseChannelsShare('朋友分享 https://weixin.qq.com/sph/abc_123?x=1。请看')).toBe('abc_123')
    expect(parseChannelsShare('https://channels.weixin.qq.com/finder-preview/pages/sph?x=1&id=abc_123')).toBe('abc_123')
    expect(parseChannelsShare('https://weixin.qq.com.example.org/sph/abc_123')).toBeNull()
    expect(parseChannelsShare('https://example.org/?next=https://weixin.qq.com/sph/abc_123')).toBeNull()
    expect(parseChannelsShare('https://channels.weixin.qq.com/other?id=abc_123')).toBeNull()
    expect(parseChannelsShare('https://channels.weixin.qq.com/finder-preview/pages/sph?id=abc%2F123')).toBeNull()
    expect(parseChannelsShare('https://weixin.qq.com/sph/abc%2F123')).toBeNull()
  })

  it('拒绝带 URL 用户信息或非默认端口的视频号分享链接', () => {
    for (const authority of ['fixture@weixin.qq.com', ':fixture@weixin.qq.com', 'weixin.qq.com:8443']) {
      expect(parseChannelsShare(`https://${authority}/sph/abc_123`)).toBeNull()
    }
    expect(parseChannelsShare('https://weixin.qq.com:443/sph/abc_123')).toBe('abc_123')
  })

  it('仅向元宝发送 Cookie，再使用临时凭据向视频号换取可播放地址', async () => {
    const h264 = 'https://finder.video.qq.com/stodownload?sig=test-h264'
    setYuanbaoCookie(cookie)
    fetchMock.mockResolvedValueOnce(signResponse()).mockResolvedValueOnce(Response.json({
      errCode: 0,
      data: {
        authorInfo: { nickname: ' 测试作者 ' },
        feedInfo: {
          description: ' 测试视频 ',
          h264VideoInfo: { videoUrl: h264 },
          h265VideoInfo: { videoUrl: 'https://finder.video.qq.com/stodownload?sig=test-h265' }
        }
      }
    }))

    await expect(inspectChannels('abc_123', 'direct', signal)).resolves.toEqual({
      title: '测试视频', author: '测试作者', videoUrl: h264
    })
    const [yuanbao, channels] = fetchMock.mock.calls
    expect(yuanbao[0]).toBe('https://yuanbao.tencent.com/api/weixin/get_parse_result')
    expect(yuanbao[1]).toMatchObject({ method: 'POST', redirect: 'manual', headers: { Cookie: cookie, 'X-Id': 'test-user' } })
    expect(JSON.parse(yuanbao[1].body as string)).toEqual({ type: 'video_channel_url', url: 'https://weixin.qq.com/sph/abc_123', scene: 1 })
    expect(new URL(channels[0]).pathname).toBe('/finder-preview/api/feed/get_feed_info')
    expect(new URL(channels[0]).origin).toBe('https://channels.weixin.qq.com')
    expect(new Headers(channels[1].headers).has('cookie')).toBe(false)
    expect(JSON.parse(channels[1].body as string)).toEqual({ baseReq: { generalToken: 'fixture' }, exportId: 'test-export' })
    expect(yuanbao[2]).toBe('direct')
    expect(channels[2]).toBe('direct')
  })

  it('处理缺少登录态、登录过期和没有可下载视频的情况', async () => {
    await expect(inspectChannels('abc_123', 'system', signal)).rejects.toThrow('填写元宝 Cookie')
    expect(fetchMock).not.toHaveBeenCalled()
    setYuanbaoCookie(cookie)
    fetchMock.mockResolvedValueOnce(Response.json({ error: { code: 20036 } }))
    await expect(inspectChannels('abc_123', 'system', signal)).rejects.toThrow('登录态已失效')
    fetchMock.mockResolvedValueOnce(signResponse()).mockResolvedValueOnce(Response.json({
      errCode: 0, data: { feedInfo: { videoUrl: 'https://qq.com.example.org/generic.mp4' } }
    }))
    await expect(inspectChannels('abc_123', 'system', signal)).rejects.toThrow('没有可下载的视频')
  })

  it('免元宝方式只发送分享链接，并拒绝非腾讯媒体地址', async () => {
    const h264 = 'https://finder.video.qq.com/stodownload?sig=fixture'
    setYuanbaoCookie(cookie)
    fetchMock.mockResolvedValueOnce(Response.json({
      ok: true,
      data: { h264_url: h264, author: '第三方作者', description: '第三方视频' }
    }))
    await expect(inspectChannels('abc_123', 'direct', signal, 'mtotech')).resolves.toEqual({
      title: '第三方视频', author: '第三方作者', videoUrl: h264
    })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init, mode] = fetchMock.mock.calls[0]
    expect(url).toBe('https://v.mtotech.com/api/resolve')
    expect(JSON.parse(init.body as string)).toEqual({ url: 'https://weixin.qq.com/sph/abc_123' })
    expect(new Headers(init.headers).has('cookie')).toBe(false)
    expect(init.redirect).toBe('manual')
    expect(mode).toBe('direct')

    fetchMock.mockResolvedValueOnce(Response.json({
      ok: true, data: { h264_url: 'https://example.com/video.mp4' }
    }))
    await expect(inspectChannels('abc_123', 'system', signal, 'mtotech')).rejects.toThrow('未返回可下载的视频')
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('文件校验失败后，暂停并继续重试仍会刷新签名地址', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'm3u8-agent-channels-'))
    const outputPath = join(directory, '视频号_abc_123.mp4')
    const refreshed = 'https://finder.video.qq.com/stodownload?sig=new'
    const refreshUrl = vi.fn<(signal: AbortSignal) => Promise<string>>()
      .mockImplementationOnce((signal) => new Promise((_, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason), { once: true })
      }))
      .mockResolvedValueOnce(refreshed)
    const output = Buffer.from('verified fixture')
    vi.mocked(verifyMp4Video)
      .mockRejectedValueOnce(new Error('没有视频轨'))
      .mockResolvedValueOnce(undefined)
    const job = new DirectDownloadJob({
      variantUrl: 'https://finder.video.qq.com/stodownload?sig=old',
      outputPath,
      userAgent: CHANNELS_USER_AGENT,
      referer: CHANNELS_REFERER,
      verifyMp4: true,
      refreshUrl
    }, () => {})
    try {
      fetchMock.mockResolvedValueOnce(new Response('could not play'))
        .mockResolvedValueOnce(new Response('could not play'))
      await expect(job.start()).resolves.toMatchObject({ status: 'failed', error: expect.stringContaining('MP4') })
      await expect(readFile(outputPath)).rejects.toMatchObject({ code: 'ENOENT' })
      await expect(readFile(`${outputPath}.part`)).rejects.toMatchObject({ code: 'ENOENT' })

      const retry = job.retry()
      await vi.waitFor(() => expect(refreshUrl).toHaveBeenCalledTimes(1))
      await expect(job.pause()).resolves.toMatchObject({ status: 'paused' })
      await retry
      fetchMock.mockResolvedValueOnce(new Response(output)).mockResolvedValueOnce(new Response(output))
      await expect(job.resume()).resolves.toMatchObject({ status: 'completed', percent: 100 })
      expect(await readFile(outputPath)).toEqual(output)
      expect(refreshUrl).toHaveBeenCalledTimes(2)
      expect(fetchMock.mock.calls.slice(2).map(([url]) => url)).toEqual([refreshed, refreshed])
      for (const [, init] of fetchMock.mock.calls) {
        expect(new Headers(init.headers).get('referer')).toBe(CHANNELS_REFERER)
        expect(new Headers(init.headers).has('cookie')).toBe(false)
      }
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  })

  it('取消只在写盘和 .part 清理完成后发布终态', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'm3u8-agent-cancel-'))
    const outputPath = join(directory, '视频号_fixture.mp4')
    const partPath = `${outputPath}.part`
    const content = Buffer.from('downloaded bytes')
    const stream = new TransformStream<Uint8Array, Uint8Array>()
    const writer = stream.writable.getWriter()
    const notify = vi.fn()
    const job = new DirectDownloadJob({
      variantUrl: 'https://fixture.invalid/video.mp4', outputPath, userAgent: CHANNELS_USER_AGENT
    }, notify)
    try {
      fetchMock.mockResolvedValueOnce(new Response(null, { headers: { 'Content-Length': '32' } }))
        .mockResolvedValueOnce(new Response(stream.readable, { headers: { 'Content-Length': '32' } }))
      const download = job.start()
      await writer.write(content)
      await vi.waitFor(async () => expect(await readFile(partPath)).toEqual(content))

      const cancel = job.cancel()
      const statusWhileStopping = job.getSnapshot().status
      await writer.abort()
      await expect(cancel).resolves.toMatchObject({ status: 'cancelled' })
      await download
      expect(statusWhileStopping).toBe('downloading')
      await expect(readFile(partPath)).rejects.toMatchObject({ code: 'ENOENT' })
      expect(notify).toHaveBeenLastCalledWith(expect.objectContaining({ snapshot: expect.objectContaining({ status: 'cancelled' }) }))
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  })
})

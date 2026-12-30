import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createServer } from 'node:http'
import { mkdir, mkdtemp, realpath, rm, stat, writeFile } from 'node:fs/promises'
import { createReadStream } from 'node:fs'
import { tmpdir } from 'node:os'
import { extname, join, normalize } from 'node:path'
import { _electron as electron } from 'playwright'

const KEY_BYTES = Buffer.alloc(16, 0x42)
const KEY_HEX = KEY_BYTES.toString('hex')

const fixtureDir = await mkdtemp(
  join(tmpdir(), ['m3u8', 'agent', 'fixture'].join('-'))
)
const keyPath = join(fixtureDir, 'key.bin')
const keyInfoPath = join(fixtureDir, 'key_info.txt')
let referer = ''
let serveWrongKey = false
let segmentDelayMs = 0
let tweetChunkDelayMs = 0
let tweetIgnoreRange = false
let tweetUserAgent = ''
let fxTwitterRequests = 0
const tweetRangeStarts = []
const tweetId = '1900000000000000001'
const tweetStatusUrl = `https://x.com/fixtureuser/status/${tweetId}`
const channelsShare = 'https://weixin.qq.com/sph/channels_fixture'
const yuanbaoCookie = ['hy_user=fixture-user', 'hy_token=fixture-session'].join('; ')
const channelsResponseCookie = 'channels_fixture_response'
const mtotechShare = 'https://weixin.qq.com/sph/mtotech_fixture'
let mtotechRequests = 0
let channelsMediaRequests = 0
let serveInvalidChannelsMp4 = true
const douyinAwemeId = '7717680352180866358'
const douyinVideoLink = `https://www.douyin.com/video/${douyinAwemeId}`
let douyinShareRequests = 0
let douyinPlayRequests = 0
let douyinFailPlay = true

function douyinShareHtml() {
  const payload = {
    loaderData: {
      'video_(id)/page': {
        videoInfoRes: {
          item_list: [
            {
              aweme_id: douyinAwemeId,
              desc: '抖音本地样本',
              author: { nickname: '抖音样本作者' },
              images: null,
              video: { play_addr: { uri: 'douyinfixture', url_list: [] } }
            }
          ],
          filter_list: []
        }
      }
    }
  }
  return `<html><body><script>window._ROUTER_DATA = ${JSON.stringify(payload)}</script></body></html>`
}


await writeFile(keyPath, KEY_BYTES)

function tweetFixtureJson(id, origin) {
  return {
    __typename: 'Tweet',
    id_str: id,
    text: 'Fixture tweet body for the Twitter download smoke test.',
    created_at: '2026-01-02T03:04:05.000Z',
    user: {
      name: 'Fixture User',
      screen_name: 'fixtureuser',
      profile_image_url_https: `${origin}/avatar.jpg`
    },
    mediaDetails: [
      {
        type: 'video',
        media_url_https: `${origin}/poster.jpg`,
        original_info: { width: 1280, height: 720 },
        video_info: {
          duration_millis: 4000,
          variants: [
            {
              content_type: 'application/x-mpegURL',
              url: `${origin}/tweet.m3u8`
            },
            {
              content_type: 'video/mp4',
              bitrate: 500000,
              url: `${origin}/vid/avc1/640x360/tweet.mp4`
            },
            {
              content_type: 'video/mp4',
              bitrate: 1500000,
              url: `${origin}/vid/avc1/1280x720/tweet.mp4`
            }
          ]
        }
      },
      {
        type: 'video',
        media_url_https: `${origin}/poster.jpg`,
        original_info: { width: 720, height: 1280 },
        video_info: {
          duration_millis: 3000,
          variants: [
            {
              content_type: 'application/x-mpegURL',
              url: `${origin}/tweet2.m3u8`
            },
            {
              content_type: 'video/mp4',
              bitrate: 400000,
              url: `${origin}/vid/avc1/360x640/tweet2.mp4`
            },
            {
              content_type: 'video/mp4',
              bitrate: 1200000,
              url: `${origin}/vid/avc1/720x1280/tweet2.mp4`
            }
          ]
        }
      }
    ]
  }
}

async function serveTweetMp4(request, response, filePath) {
  const info = await stat(filePath)
  const rangeHeader = tweetIgnoreRange ? undefined : request.headers.range
  let start = 0
  let end = info.size - 1
  let status = 200

  if (rangeHeader) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader)
    if (!match) {
      response.writeHead(400).end('bad range')
      return
    }
    if (match[1]) {
      start = Number(match[1])
      if (match[2]) {
        end = Number(match[2])
      }
    } else if (match[2]) {
      start = Math.max(0, info.size - Number(match[2]))
    }
    if (start >= info.size || end < start) {
      response.writeHead(416, {
        'Content-Range': `bytes */${info.size}`
      })
      response.end()
      return
    }
    end = Math.min(end, info.size - 1)
    status = 206
  }

  const headers = {
    'Content-Type': 'video/mp4',
    'Content-Length': String(end - start + 1),
    'Accept-Ranges': 'bytes'
  }
  if (status === 206) {
    headers['Content-Range'] = `bytes ${start}-${end}/${info.size}`
    if (start > 0) {
      tweetRangeStarts.push(start)
    }
  }
  response.writeHead(status, headers)

  if (tweetChunkDelayMs <= 0) {
    createReadStream(filePath, { start, end }).pipe(response)
    return
  }

  try {
    const stream = createReadStream(filePath, {
      start,
      end,
      highWaterMark: 16 * 1024
    })
    for await (const chunk of stream) {
      if (response.destroyed) {
        break
      }
      response.write(chunk)
      await new Promise((resolve) => setTimeout(resolve, tweetChunkDelayMs))
    }
    response.end()
  } catch {
    response.destroy()
  }
}

const server = createServer(async (request, response) => {
  try {
    const requestUrl = new URL(request.url || '/', 'http://127.0.0.1')
    const origin = `http://${request.headers.host}`

    if (requestUrl.pathname === '/api/resolve') {
      mtotechRequests += 1
      const chunks = []
      for await (const chunk of request) chunks.push(chunk)
      const expected = JSON.stringify({ url: mtotechShare })
      if (request.method !== 'POST' || request.headers.cookie || Buffer.concat(chunks).toString() !== expected) {
        response.writeHead(400).end()
        return
      }
      response.writeHead(200, { 'Content-Type': 'application/json' })
      response.end(JSON.stringify({ ok: true, data: {
        author: '免元宝样本作者', description: '免元宝本地样本',
        h264_url: 'https://finder.video.qq.com/channels-fixture.mp4?resolver=mtotech'
      } }))
      return
    }

    if (requestUrl.pathname === '/api/weixin/get_parse_result') {
      if (request.method !== 'POST' || request.headers.cookie !== yuanbaoCookie) {
        response.writeHead(401).end()
        return
      }
      const chunks = []
      for await (const chunk of request) chunks.push(chunk)
      if (JSON.parse(Buffer.concat(chunks)).url !== channelsShare) {
        response.writeHead(400).end()
        return
      }
      const playable = new URL('https://channels.weixin.qq.com/finder-preview/pages/feed')
      playable.searchParams.set('token', 'fixture')
      playable.searchParams.set('eid', 'fixture')
      response.setHeader('Set-Cookie', `${channelsResponseCookie}=offline; Max-Age=3600; Path=/`)
      response.writeHead(200, { 'Content-Type': 'application/json' })
      response.end(JSON.stringify({ data: { playable_url: playable.href } }))
      return
    }

    if (requestUrl.pathname === '/finder-preview/api/feed/get_feed_info') {
      if (request.headers.cookie || request.headers.authorization) {
        response.writeHead(400).end()
        return
      }
      response.writeHead(200, { 'Content-Type': 'application/json' })
      response.end(JSON.stringify({ errCode: 0, data: {
        authorInfo: { nickname: '视频号样本作者' },
        feedInfo: {
          description: '视频号本地样本',
          h264VideoInfo: { videoUrl: 'https://finder.video.qq.com/channels-fixture.mp4?sig=offline' }
        }
      } }))
      return
    }

    if (requestUrl.pathname === '/channels-fixture.mp4') {
      if (request.headers.cookie || request.headers.referer !== origin + '/') {
        response.writeHead(403).end()
        return
      }
      channelsMediaRequests += 1
      response.setHeader('Cache-Control', 'public, max-age=3600')
      if (serveInvalidChannelsMp4) {
        const headerOnly = Buffer.from('0000000c6674797069736f6d', 'hex')
        response.writeHead(200, { 'Content-Type': 'video/mp4', 'Content-Length': headerOnly.length })
        response.end(headerOnly)
        return
      }
      await serveTweetMp4(request, response, join(fixtureDir, 'tweet.mp4'))
      return
    }

    if (requestUrl.pathname === '/douyin-share.html') {
      const userAgent = request.headers['user-agent'] || ''
      if (request.headers.cookie || request.headers.authorization || !userAgent.includes('iPhone')) {
        response.writeHead(400).end()
        return
      }
      douyinShareRequests += 1
      response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
      response.end(douyinShareHtml())
      return
    }

    if (requestUrl.pathname === '/douyin-play.mp4') {
      if (request.headers.cookie || request.headers.authorization) {
        response.writeHead(403).end()
        return
      }
      douyinPlayRequests += 1
      if (douyinFailPlay) {
        response.writeHead(503).end()
        return
      }
      await serveTweetMp4(request, response, join(fixtureDir, 'tweet.mp4'))
      return
    }

    // Twitter fixture 路由必须在 referer 校验之前：推文请求不携带 Referer。
    if (requestUrl.pathname === '/tweet-result') {
      const userAgent = request.headers['user-agent'] || ''
      tweetUserAgent = userAgent
      if (!userAgent) {
        response.writeHead(400, { 'Content-Type': 'application/json' })
        response.end('{"error":"Bad request."}')
        return
      }
      const id = requestUrl.searchParams.get('id') || ''
      if (id === '404') {
        response.writeHead(404, { 'Content-Type': 'text/html' })
        response.end('<html class="dog"><title>X / ?</title></html>')
        return
      }
      if (id === '9999') {
        response.writeHead(200, { 'Content-Type': 'application/json' })
        response.end(
          JSON.stringify({
            __typename: 'TweetTombstone',
            tombstone: { text: { text: 'This post was deleted by the post author.' } }
          })
        )
        return
      }
      if (id === '8888') {
        response.writeHead(200, { 'Content-Type': 'application/json' })
        response.end(
          JSON.stringify({ __typename: 'TweetTombstone', tombstone: {} })
        )
        return
      }
      if (id === '7777') {
        response.writeHead(200, { 'Content-Type': 'application/json' })
        response.end(
          JSON.stringify({
            __typename: 'Tweet',
            id_str: id,
            text: 'no media here',
            user: { name: 'No Media', screen_name: 'nomedia' },
            mediaDetails: []
          })
        )
        return
      }
      response.writeHead(200, { 'Content-Type': 'application/json' })
      response.end(JSON.stringify(tweetFixtureJson(id, origin)))
      return
    }

    if (requestUrl.pathname === '/2/status/1900000000000000001') {
      fxTwitterRequests += 1
      if (request.headers.cookie) {
        response.writeHead(400).end('cookies are not allowed')
        return
      }
      response.writeHead(200, { 'Content-Type': 'application/json' })
      response.end(JSON.stringify({
        code: 200,
        status: {
          text: 'FxTwitter fixture tweet',
          created_at: '2026-01-02T03:04:05.000Z',
          author: { name: 'Fx Fixture User', screen_name: 'fixtureuser', avatar_url: origin + '/avatar.jpg' },
          media: { all: [{
            id: 'fx-media-1', type: 'video', width: 1280, height: 720, duration: 4,
            formats: [
              { container: 'm3u8', url: origin + '/tweet.m3u8' },
              { container: 'mp4', bitrate: 1500000, url: origin + '/vid/avc1/1280x720/tweet.mp4' },
              { container: 'mp4', bitrate: 500000, url: origin + '/vid/avc1/640x360/tweet.mp4' }
            ]
          }] }
        }
      }))
      return
    }

    if (
      requestUrl.pathname.startsWith('/vid/avc1/') &&
      requestUrl.pathname.endsWith('.mp4')
    ) {
      const fileName = requestUrl.pathname.includes('tweet2.mp4')
        ? 'tweet2.mp4'
        : 'tweet.mp4'
      await serveTweetMp4(request, response, join(fixtureDir, fileName))
      return
    }

    if (
      requestUrl.pathname === '/poster.jpg' ||
      requestUrl.pathname === '/avatar.jpg'
    ) {
      const image = Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
        'base64'
      )
      response.writeHead(200, {
        'Content-Type': 'image/png',
        'Content-Length': String(image.length)
      })
      response.end(image)
      return
    }

    if (referer && request.headers.referer !== referer) {
      response.writeHead(403).end('missing referer')
      return
    }
    const relative = decodeURIComponent(requestUrl.pathname).replace(/^\/+/, '')
    if (serveWrongKey && relative === 'key.bin') {
      const wrongKey = Buffer.alloc(16, 0x43)
      response.writeHead(200, {
        'Content-Length': String(wrongKey.length),
        'Content-Type': 'application/octet-stream'
      })
      response.end(wrongKey)
      return
    }
    const filePath = normalize(join(fixtureDir, relative))
    if (!filePath.startsWith(fixtureDir)) {
      response.writeHead(403).end('forbidden')
      return
    }
    const info = await stat(filePath)
    if (!info.isFile()) {
      response.writeHead(404).end('not found')
      return
    }
    if (segmentDelayMs > 0 && /\.(ts|aac|mp4|m4s)$/i.test(filePath)) {
      await new Promise((resolve) => setTimeout(resolve, segmentDelayMs))
    }
    const contentTypes = {
      '.m3u8': 'application/vnd.apple.mpegurl',
      '.ts': 'video/mp2t',
      '.mp4': 'video/mp4',
      '.bin': 'application/octet-stream'
    }
    response.writeHead(200, {
      'Content-Length': String(info.size),
      'Content-Type': contentTypes[extname(filePath)] || 'application/octet-stream',
      'Access-Control-Allow-Origin': '*'
    })
    createReadStream(filePath)
      .on('error', () => response.destroy())
      .pipe(response)
  } catch {
    response.writeHead(404).end('not found')
  }
})

await new Promise((resolve) => {
  server.listen(0, '127.0.0.1', resolve)
})
const port = server.address().port
const baseUrl = `http://127.0.0.1:${port}`
referer = `${baseUrl}/page`

await writeFile(
  keyInfoPath,
  `${baseUrl}/key.bin\n${keyPath}\n${KEY_HEX}\n`
)

run('ffmpeg', [
  '-hide_banner',
  '-y',
  '-f',
  'lavfi',
  '-i',
  'testsrc=size=640x360:rate=30',
  '-t',
  '5',
  '-an',
  '-c:v',
  'libx264',
  '-preset',
  'veryfast',
  '-pix_fmt',
  'yuv420p',
  '-g',
  '60',
  '-f',
  'hls',
  '-hls_time',
  '2',
  '-hls_playlist_type',
  'vod',
  '-hls_key_info_file',
  keyInfoPath,
  '-hls_segment_filename',
  join(fixtureDir, 'v%03d.ts'),
  join(fixtureDir, 'video.m3u8')
])

run('ffmpeg', [
  '-hide_banner',
  '-y',
  '-f',
  'lavfi',
  '-i',
  'sine=frequency=440:sample_rate=44100',
  '-t',
  '5',
  '-vn',
  '-c:a',
  'aac',
  '-b:a',
  '128k',
  '-f',
  'hls',
  '-hls_time',
  '2',
  '-hls_playlist_type',
  'vod',
  '-hls_key_info_file',
  keyInfoPath,
  '-hls_segment_filename',
  join(fixtureDir, 'a%03d.aac'),
  join(fixtureDir, 'audio.m3u8')
])

run('ffmpeg', [
  '-hide_banner',
  '-y',
  '-f',
  'lavfi',
  '-i',
  'testsrc=size=640x360:rate=30',
  '-f',
  'lavfi',
  '-i',
  'sine=frequency=660:sample_rate=44100',
  '-t',
  '4',
  '-c:v',
  'libx264',
  '-preset',
  'veryfast',
  '-pix_fmt',
  'yuv420p',
  '-g',
  '60',
  '-c:a',
  'aac',
  '-b:a',
  '128k',
  '-f',
  'hls',
  '-hls_time',
  '2',
  '-hls_segment_type',
  'fmp4',
  '-hls_fmp4_init_filename',
  'fmp4-init.mp4',
  '-hls_playlist_type',
  'vod',
  '-hls_segment_filename',
  join(fixtureDir, 'fmp4-seg%03d.m4s'),
  join(fixtureDir, 'fmp4.m3u8')
])

run('ffmpeg', [
  '-hide_banner',
  '-y',
  '-f',
  'lavfi',
  '-i',
  'testsrc=size=640x360:rate=30',
  '-f',
  'lavfi',
  '-i',
  'sine=frequency=880:sample_rate=44100',
  '-t',
  '4',
  '-c:v',
  'libx264',
  '-preset',
  'veryfast',
  '-pix_fmt',
  'yuv420p',
  '-g',
  '60',
  '-c:a',
  'aac',
  '-b:a',
  '96k',
  join(fixtureDir, 'tweet.mp4')
])

run('ffmpeg', [
  '-hide_banner',
  '-y',
  '-f',
  'lavfi',
  '-i',
  'testsrc2=size=360x640:rate=24',
  '-f',
  'lavfi',
  '-i',
  'sine=frequency=440:sample_rate=44100',
  '-t',
  '3',
  '-c:v',
  'libx264',
  '-preset',
  'veryfast',
  '-pix_fmt',
  'yuv420p',
  '-g',
  '48',
  '-c:a',
  'aac',
  '-b:a',
  '64k',
  join(fixtureDir, 'tweet2.mp4')
])

await writeFile(
  join(fixtureDir, 'master.m3u8'),
  `#EXTM3U
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aud",NAME="English",DEFAULT=YES,AUTOSELECT=YES,URI="audio.m3u8"
#EXT-X-STREAM-INF:BANDWIDTH=900000,RESOLUTION=640x360,CODECS="avc1.42c01e,mp4a.40.2",AUDIO="aud"
video.m3u8
`
)

await writeFile(
  join(fixtureDir, 'fmp4-master.m3u8'),
  `#EXTM3U
#EXT-X-STREAM-INF:BANDWIDTH=900000,RESOLUTION=640x360,CODECS="avc1.42c01e,mp4a.40.2"
fmp4.m3u8
`
)

const executablePath = process.env.E2E_EXECUTABLE
const profile = join(fixtureDir, 'profile')
const userDataArg = `--user-data-dir=${profile}`
const app = await electron.launch({
  ...(executablePath
    ? { executablePath, args: [userDataArg] }
    : { args: [userDataArg, '.'] }),
  env: {
    ...process.env,
    ELECTRON_DISABLE_SECURITY_WARNINGS: '1',
    M3U8_AGENT_E2E: '1',
    M3U8_AGENT_TWITTER_API_BASE: baseUrl,
    M3U8_AGENT_FXTWITTER_API_BASE: baseUrl
  }
})

const page = await app.firstWindow()
await app.evaluate(({ BrowserWindow }) => {
  const window = BrowserWindow.getAllWindows()[0]
  window.setSize(1440, 920)
})
await page.waitForTimeout(300)
const consoleErrors = []
const mainLogs = []
app.process().stderr?.on('data', (chunk) => {
  mainLogs.push(chunk.toString())
})
page.on('console', (message) => {
  if (message.type() === 'error') {
    consoleErrors.push(message.text())
  }
})
page.on('pageerror', (error) => {
  consoleErrors.push(error.message)
})

let originalSettings = null

try {
  await page.getByRole('heading', { name: 'StreamQuay', exact: true }).waitFor()
  const identity = await app.evaluate(({ app }) => ({ name: app.getName(), userData: app.getPath('userData') }))
  assert.equal(identity.name, 'StreamQuay')
  assert.equal(await realpath(identity.userData), await realpath(profile))
  assert.equal(await page.title(), 'StreamQuay')
  originalSettings = await page.evaluate(() => window.api.getSettings())
  const downloadsDir = join(fixtureDir, 'outputs')
  await mkdir(downloadsDir, { recursive: true })
  await page.evaluate(
    async ({ outputDir }) => {
      await window.api.updateSettings({ outputDir, concurrency: 4, networkMode: 'system' })
    },
    { outputDir: downloadsDir }
  )

  const tweetSourcePath = join(fixtureDir, 'tweet.mp4')
  const tweet2SourcePath = join(fixtureDir, 'tweet2.mp4')
  const tweetSourceSize = (await stat(tweetSourcePath)).size
  const tweet2SourceSize = (await stat(tweet2SourcePath)).size

  const listTasks = () => page.evaluate(() => window.api.listTasks())
  const findTask = async (taskId) =>
    (await listTasks()).find((task) => task.taskId === taskId)
  const submitTask = (request) =>
    page.evaluate((payload) => window.api.submitTask(payload), request)

  const waitForNewTask = async (url, knownIds, timeoutMs = 10_000) => {
    let found = null
    await waitFor(async () => {
      const tasks = await listTasks()
      found = tasks.find(
        (task) => task.sourceUrl === url && !knownIds.has(task.taskId)
      )
      return Boolean(found)
    }, timeoutMs)
    return found
  }

  const waitForTaskStatus = async (taskId, status, timeoutMs = 30_000) => {
    let last = null
    await waitFor(async () => {
      last = await findTask(taskId)
      return Boolean(last && last.status === status)
    }, timeoutMs)
    return last
  }

  const waitForTaskDone = async (taskId, timeoutMs = 60_000) => {
    let last = null
    await waitFor(async () => {
      const task = await findTask(taskId)
      if (!task) {
        return false
      }
      last = task
      if (task.status === 'failed' || task.status === 'cancelled') {
        throw new Error(
          `task ${taskId} ${task.status}: ${task.error || task.message}`
        )
      }
      return task.status === 'completed'
    }, timeoutMs)
    return last
  }

  const submitUrlViaUi = async (url) => {
    await page.locator('input[placeholder*="m3u8"]').fill(url)
    const submit = page.getByRole('button', { name: '解析链接' })
    await submit.waitFor({ state: 'visible', timeout: 10_000 })
    await page.waitForFunction(
      () => {
        const button = Array.from(document.querySelectorAll('button')).find(
          (item) => (item.textContent || '').trim() === '解析链接'
        )
        return Boolean(button && !button.disabled)
      },
      null,
      { timeout: 10_000 }
    )
    await submit.click()
  }

  const selectTask = async (taskId) => {
    await page
      .locator(`[data-testid="task-item"][data-task-id="${taskId}"]`)
      .click()
    await page.waitForFunction(
      (id) =>
        document.querySelector('[data-testid="task-detail"]')?.getAttribute(
          'data-task-id'
        ) === id,
      taskId,
      { timeout: 10_000 }
    )
  }

  const fileExists = (filePath) =>
    stat(filePath)
      .then(() => true)
      .catch(() => false)

  const probeDuration = (filePath) => {
    const value = Number(
      run('ffprobe', [
        '-v',
        'error',
        '-show_entries',
        'format=duration',
        '-of',
        'default=nw=1:nk=1',
        filePath
      ]).trim()
    )
    if (!Number.isFinite(value)) {
      throw new Error(`unexpected MP4 duration for ${filePath}`)
    }
    return value
  }

  // --- 1. 单个 HLS 任务：UI 提交、自动下载、详情视图与本地播放 ---
  await page.getByRole('button', { name: /^请求头/ }).click()
  await page.locator('input[placeholder="https://example.com/"]').fill(referer)
  await page.getByLabel('元宝 Cookie', { exact: true }).fill('incomplete=fixture')
  await page.getByRole('button', { name: '应用请求头' }).click()
  await page.getByText('无法保存元宝 Cookie', { exact: true }).waitFor()
  await page.getByRole('dialog').getByRole('button', { name: '关闭' }).click()

  const hlsUrl = `${baseUrl}/master.m3u8`
  await submitUrlViaUi(hlsUrl)
  const hlsCreated = await waitForNewTask(hlsUrl, new Set())
  const hlsTaskId = hlsCreated.taskId
  await page.waitForSelector('[data-testid="task-detail"]', {
    timeout: 15_000
  })
  const hlsDone = await waitForTaskDone(hlsTaskId, 60_000)
  const outputPath = hlsDone.outputPath
  if (!outputPath || !outputPath.startsWith(`${downloadsDir}/`)) {
    throw new Error(`unexpected HLS output path: ${outputPath}`)
  }
  if (!outputPath.endsWith('.mp4')) {
    throw new Error(`HLS output is not an MP4: ${outputPath}`)
  }
  const outputInfo = await stat(outputPath)
  if (outputInfo.size <= 0) {
    throw new Error('output MP4 is empty')
  }
  const duration = probeDuration(outputPath)
  if (duration < 3) {
    throw new Error(`unexpected MP4 duration: ${duration}`)
  }

  await page.waitForSelector(
    `[data-testid="task-item"][data-task-id="${hlsTaskId}"][data-status="completed"]`,
    { timeout: 15_000 }
  )
  await page.waitForSelector('[data-testid="task-detail"] h2', {
    timeout: 15_000
  })
  await page.waitForSelector('text=Segment 1', { timeout: 15_000 })
  await page.getByText('Segment 1', { exact: true }).first().click()
  await page.waitForSelector('text=Media Sequence', { timeout: 5_000 })
  await page.waitForSelector('video', { timeout: 10_000 })
  await page.waitForTimeout(1_500)
  if ((await page.getByText('预览失败', { exact: true }).count()) > 0) {
    throw new Error(
      `HLS preview failed\nconsole=${JSON.stringify(
        consoleErrors
      )}\nmain=${mainLogs.join('').slice(-4000)}`
    )
  }
  await page.locator('[data-testid="task-play-local"]').click()
  await page.waitForFunction(
    () => document.querySelector('video')?.src.startsWith('m3u8-media://'),
    null,
    { timeout: 10_000 }
  )
  await page.screenshot({ path: '/tmp/m3u8-agent-e2e.png' })

  // --- 2. 单个推文任务：UI 提交、详情面板与输出校验 ---
  const knownBeforeTweet = new Set((await listTasks()).map((task) => task.taskId))
  await submitUrlViaUi(tweetStatusUrl)
  const tweetCreated = await waitForNewTask(tweetStatusUrl, knownBeforeTweet)
  const tweetTaskId = tweetCreated.taskId
  await page.waitForFunction(
    (id) =>
      document.querySelector('[data-testid="task-detail"]')?.getAttribute(
        'data-task-id'
      ) === id,
    tweetTaskId,
    { timeout: 10_000 }
  )
  await page.waitForSelector('[data-testid="twitter-result"]', {
    timeout: 15_000
  })
  await page.waitForSelector('text=@fixtureuser', { timeout: 10_000 })
  await page.waitForSelector(
    'text=Fixture tweet body for the Twitter download smoke test.',
    { timeout: 10_000 }
  )
  await page.waitForSelector('[data-testid="twitter-variant-select"]', {
    timeout: 10_000
  })
  const tweetVariantOptions = await page
    .locator('[data-testid="twitter-variant-select"] option')
    .evaluateAll((options) =>
      options.map((option) => ({
        value: option.value,
        label: option.textContent || ''
      }))
    )
  if (
    tweetVariantOptions.length !== 2 ||
    !/720/.test(tweetVariantOptions[0].label)
  ) {
    throw new Error(
      `unexpected tweet variants: ${JSON.stringify(tweetVariantOptions)}`
    )
  }
  const tweetDone = await waitForTaskDone(tweetTaskId, 60_000)
  const tweetPath = tweetDone.outputPath
  if (!tweetPath || !tweetPath.endsWith('fixtureuser_1900000000000000001_720p_1.mp4')) {
    throw new Error(`unexpected tweet output path: ${tweetPath}`)
  }
  const tweetInfo = await stat(tweetPath)
  if (tweetInfo.size !== tweetSourceSize) {
    throw new Error(
      `tweet download size ${tweetInfo.size} != source ${tweetSourceSize}`
    )
  }
  const tweetDuration = probeDuration(tweetPath)
  if (tweetDuration < 3) {
    throw new Error(`unexpected tweet MP4 duration: ${tweetDuration}`)
  }
  const tweetStreams = run('ffprobe', [
    '-v',
    'error',
    '-show_entries',
    'stream=codec_type',
    '-of',
    'csv=p=0',
    tweetPath
  ])
    .trim()
    .split(/\s+/)
  if (!tweetStreams.includes('video') || !tweetStreams.includes('audio')) {
    throw new Error(`unexpected tweet MP4 streams: ${tweetStreams.join(',')}`)
  }

  // --- 2b. FxTwitter 解析方式：第三方请求、映射与下载 ---
  await app.evaluate(({ net }, fixtureBase) => {
    const fetch = net.fetch.bind(net)
    net.fetch = async (input, init) => {
      const url = new URL(input)
      if (url.hostname === 'api.fxtwitter.com' && url.pathname.startsWith('/2/status/')) {
        const headers = new Headers(init.headers)
        if (
          headers.has('cookie') ||
          headers.has('authorization') ||
          init.credentials !== 'omit' ||
          init.cache !== 'no-store'
        ) {
          throw new Error('FxTwitter request included credentials or allowed caching')
        }
        return fetch(fixtureBase + url.pathname + url.search, { ...init, headers })
      }
      return fetch(input, init)
    }
  }, baseUrl)
  const twitterLinkInput = page.locator('input[placeholder*="m3u8"]')
  await twitterLinkInput.fill(tweetStatusUrl)
  const twitterResolver = page.locator('#twitter-resolver')
  await twitterResolver.selectOption('fxtwitter')
  await page.getByText('该服务可能记录请求', { exact: false }).waitFor()
  const fxKnown = new Set((await listTasks()).map((task) => task.taskId))
  await page.getByRole('button', { name: '解析链接' }).click()
  const fxCreated = await waitForNewTask(tweetStatusUrl, fxKnown)
  const fxDone = await waitForTaskDone(fxCreated.taskId, 60_000)
  if (!fxDone.outputPath || (await stat(fxDone.outputPath)).size !== tweetSourceSize) {
    throw new Error('FxTwitter task did not download the fixture MP4')
  }
  if (fxTwitterRequests !== 1) {
    throw new Error(`unexpected FxTwitter request count: ${fxTwitterRequests}`)
  }
  await twitterResolver.selectOption('syndication')
  if ((await page.getByText('该服务可能记录请求', { exact: false }).count()) !== 0) {
    throw new Error('FxTwitter third-party warning remained after resolver reset')
  }
  await page.locator('[data-testid="task-play-local"]').click()
  await page.waitForFunction(
    () => document.querySelector('video')?.src.startsWith('m3u8-media://'),
    null,
    { timeout: 10_000 }
  )
  await page.screenshot({ path: '/tmp/m3u8-agent-twitter.png' })

  // --- 3. 推文解析错误映射 ---
  const terminalIds = new Set()
  const expectTweetError = async (suffix, expected) => {
    const snapshot = await submitTask({
      kind: 'tweet',
      url: `https://x.com/fixtureuser/status/${suffix}`
    })
    const failed = await waitForTaskStatus(snapshot.taskId, 'failed', 15_000)
    const text = `${failed.error || ''} ${failed.message || ''}`
    if (!text.includes(expected)) {
      throw new Error(`tweet ${suffix} error mismatch: ${text}`)
    }
    terminalIds.add(snapshot.taskId)
  }
  await expectTweetError('404', '推文不存在')
  await expectTweetError('9999', '已被作者删除')
  await expectTweetError('7777', '不包含视频')

  // --- 4. 并发任务：HLS 与推文同时下载并全部完成 ---
  segmentDelayMs = 400
  tweetChunkDelayMs = 300
  const concurrentHls = await submitTask({
    kind: 'hls',
    url: `${baseUrl}/fmp4-master.m3u8`,
    headers: { referer }
  })
  const concurrentTweet = await submitTask({
    kind: 'tweet',
    url: tweetStatusUrl
  })
  let sawBothDownloading = false
  let concurrentHlsDone = null
  let concurrentTweetDone = null
  await waitFor(async () => {
    const tasks = await listTasks()
    const hlsTask = tasks.find((task) => task.taskId === concurrentHls.taskId)
    const tweetTask = tasks.find(
      (task) => task.taskId === concurrentTweet.taskId
    )
    for (const task of [hlsTask, tweetTask]) {
      if (task && (task.status === 'failed' || task.status === 'cancelled')) {
        throw new Error(
          `concurrent task ${task.taskId} ${task.status}: ${
            task.error || task.message
          }`
        )
      }
    }
    if (hlsTask?.status === 'downloading' && tweetTask?.status === 'downloading') {
      sawBothDownloading = true
    }
    if (hlsTask?.status === 'completed') {
      concurrentHlsDone = hlsTask
    }
    if (tweetTask?.status === 'completed') {
      concurrentTweetDone = tweetTask
    }
    return Boolean(concurrentHlsDone && concurrentTweetDone)
  }, 90_000)
  if (!sawBothDownloading) {
    throw new Error('two tasks were not downloading concurrently')
  }
  const fmp4Path = concurrentHlsDone.outputPath
  const fmp4Duration = probeDuration(fmp4Path)
  if (fmp4Duration < 3) {
    throw new Error(`fMP4 output invalid: ${fmp4Duration}`)
  }
  const fmp4Result = await page.evaluate(
    (taskId) => window.api.getTaskResult(taskId),
    concurrentHls.taskId
  )
  if (
    fmp4Result.kind !== 'hls' ||
    fmp4Result.result.container !== 'fmp4' ||
    !fmp4Result.result.segments[0]?.map
  ) {
    throw new Error('fMP4 fixture was not recognized')
  }
  const concurrentTweetInfo = await stat(concurrentTweetDone.outputPath)
  if (concurrentTweetInfo.size !== tweetSourceSize) {
    throw new Error(
      `concurrent tweet size ${concurrentTweetInfo.size} != source ${tweetSourceSize}`
    )
  }
  segmentDelayMs = 0
  tweetChunkDelayMs = 0

  // --- 5. HLS 暂停/继续（UI） ---
  await page.evaluate(async () => {
    await window.api.updateSettings({ concurrency: 2 })
  })
  segmentDelayMs = 800
  const lifecycle = await submitTask({
    kind: 'hls',
    url: hlsUrl,
    headers: { referer }
  })
  await waitFor(async () => {
    const task = await findTask(lifecycle.taskId)
    return Boolean(
      task &&
        task.status === 'downloading' &&
        task.totalSegments > 0 &&
        (task.completedSegments ?? 0) < task.totalSegments
    )
  }, 15_000)
  await selectTask(lifecycle.taskId)
  await page.locator('[data-testid="task-pause"]').click()
  const paused = await waitForTaskStatus(lifecycle.taskId, 'paused', 15_000)
  if (
    paused.totalSegments === undefined ||
    (paused.completedSegments ?? 0) >= paused.totalSegments
  ) {
    throw new Error('pause finished before it could be observed')
  }
  await page.waitForSelector(
    '[data-testid="task-detail"][data-status="paused"]',
    { timeout: 10_000 }
  )
  await page.locator('[data-testid="task-resume"]').click()
  const lifecycleDone = await waitForTaskDone(lifecycle.taskId, 60_000)
  const lifecycleDuration = probeDuration(lifecycleDone.outputPath)
  if (lifecycleDuration < 3) {
    throw new Error(`pause/resume output invalid: ${lifecycleDuration}`)
  }
  segmentDelayMs = 0
  await page.evaluate(async () => {
    await window.api.updateSettings({ concurrency: 4 })
  })

  // --- 6. 取消一个下载中的任务，另一个继续并完成 ---
  segmentDelayMs = 700
  tweetChunkDelayMs = 200
  const cancelTarget = await submitTask({
    kind: 'hls',
    url: hlsUrl,
    headers: { referer }
  })
  await waitForTaskStatus(cancelTarget.taskId, 'downloading', 15_000)
  const survivor = await submitTask({ kind: 'tweet', url: tweetStatusUrl })
  await waitForTaskStatus(survivor.taskId, 'downloading', 15_000)
  await selectTask(cancelTarget.taskId)
  await page.locator('[data-testid="task-cancel"]').click()
  const cancelled = await waitForTaskStatus(
    cancelTarget.taskId,
    'cancelled',
    15_000
  )
  if (cancelled.outputPath && (await fileExists(cancelled.outputPath))) {
    throw new Error('cancelled download left a final output file')
  }
  const survivorDone = await waitForTaskDone(survivor.taskId, 60_000)
  const survivorSize = (await stat(survivorDone.outputPath)).size
  if (survivorSize !== tweetSourceSize) {
    throw new Error(
      `survivor tweet size ${survivorSize} != source ${tweetSourceSize}`
    )
  }
  segmentDelayMs = 0
  tweetChunkDelayMs = 0

  // --- 7. 推文暂停/继续、Range 回退与取消清理 ---
  tweetChunkDelayMs = 200
  const tweetPauseSnapshot = await submitTask({
    kind: 'tweet',
    url: tweetStatusUrl
  })
  await waitFor(async () => {
    const task = await findTask(tweetPauseSnapshot.taskId)
    return Boolean(
      task && task.status === 'downloading' && task.bytesDownloaded > 0
    )
  }, 15_000)
  await page.evaluate(
    (taskId) => window.api.pauseTask(taskId),
    tweetPauseSnapshot.taskId
  )
  const tweetPaused = await waitForTaskStatus(
    tweetPauseSnapshot.taskId,
    'paused',
    15_000
  )
  const tweetPartSize = await stat(`${tweetPaused.outputPath}.part`)
    .then((info) => info.size)
    .catch(() => 0)
  if (tweetPartSize <= 0) {
    throw new Error('tweet pause left no .part file')
  }
  if (
    tweetPaused.totalBytes !== undefined &&
    tweetPaused.bytesDownloaded >= tweetPaused.totalBytes
  ) {
    throw new Error('tweet pause finished before it could be observed')
  }
  await page.evaluate(
    (taskId) => window.api.resumeTask(taskId),
    tweetPauseSnapshot.taskId
  )
  const tweetPauseDone = await waitForTaskDone(
    tweetPauseSnapshot.taskId,
    60_000
  )
  const tweetPauseDuration = probeDuration(tweetPauseDone.outputPath)
  if (tweetPauseDuration < 3) {
    throw new Error(`tweet pause/resume output invalid: ${tweetPauseDuration}`)
  }
  if (tweetRangeStarts.length === 0) {
    throw new Error('tweet resume did not issue a ranged request')
  }
  const tweetPauseSize = (await stat(tweetPauseDone.outputPath)).size
  if (tweetPauseSize !== tweetSourceSize) {
    throw new Error(
      `resumed tweet size ${tweetPauseSize} != source ${tweetSourceSize}`
    )
  }

  tweetIgnoreRange = true
  const tweet200Snapshot = await submitTask({
    kind: 'tweet',
    url: tweetStatusUrl
  })
  const rangeStartsBefore = tweetRangeStarts.length
  await waitFor(async () => {
    const task = await findTask(tweet200Snapshot.taskId)
    return Boolean(
      task && task.status === 'downloading' && task.bytesDownloaded > 0
    )
  }, 15_000)
  await page.evaluate(
    (taskId) => window.api.pauseTask(taskId),
    tweet200Snapshot.taskId
  )
  await waitForTaskStatus(tweet200Snapshot.taskId, 'paused', 15_000)
  await page.evaluate(
    (taskId) => window.api.resumeTask(taskId),
    tweet200Snapshot.taskId
  )
  const tweet200Done = await waitForTaskDone(tweet200Snapshot.taskId, 60_000)
  const tweet200Size = (await stat(tweet200Done.outputPath)).size
  if (tweet200Size !== tweetSourceSize) {
    throw new Error(
      `200-range resume size ${tweet200Size} != source ${tweetSourceSize}`
    )
  }
  if (tweetRangeStarts.length !== rangeStartsBefore) {
    throw new Error('fixture unexpectedly honoured Range during the 200 case')
  }
  tweetIgnoreRange = false

  const tweetCancelSnapshot = await submitTask({
    kind: 'tweet',
    url: tweetStatusUrl
  })
  await waitFor(async () => {
    const task = await findTask(tweetCancelSnapshot.taskId)
    return Boolean(
      task && task.status === 'downloading' && task.bytesDownloaded > 0
    )
  }, 15_000)
  await page.evaluate(
    (taskId) => window.api.cancelTask(taskId),
    tweetCancelSnapshot.taskId
  )
  const tweetCancelled = await waitForTaskStatus(
    tweetCancelSnapshot.taskId,
    'cancelled',
    15_000
  )
  if (
    (await fileExists(tweetCancelled.outputPath)) ||
    (await fileExists(`${tweetCancelled.outputPath}.part`))
  ) {
    throw new Error('cancelled tweet download left files behind')
  }
  tweetChunkDelayMs = 0

  // --- 8. 密钥覆盖后重试 ---
  serveWrongKey = true
  const overrideTask = await submitTask({
    kind: 'hls',
    url: hlsUrl,
    headers: { referer }
  })
  await waitForTaskStatus(overrideTask.taskId, 'failed', 30_000)
  const overrideResult = await page.evaluate(
    (taskId) => window.api.getTaskResult(taskId),
    overrideTask.taskId
  )
  if (overrideResult.kind !== 'hls') {
    throw new Error('key override task produced a non-HLS result')
  }
  if (overrideResult.result.keys.some((key) => key.keyHex === KEY_HEX)) {
    throw new Error('fixture did not return the intentionally wrong key')
  }
  const overridden = await page.evaluate(
    async ({ sessionId, keyUri, keyHex }) =>
      await window.api.setKeyOverrides({
        sessionId,
        overrides: [{ keyUri, keyHex }]
      }),
    {
      sessionId: overrideResult.result.sessionId,
      keyUri: overrideResult.result.keys[0].uri,
      keyHex: KEY_HEX
    }
  )
  if (!overridden.keys.every((key) => key.overridden)) {
    throw new Error('manual key override was not applied to all keys')
  }
  await page.evaluate(
    (taskId) => window.api.retryTask(taskId),
    overrideTask.taskId
  )
  const overrideDone = await waitForTaskDone(overrideTask.taskId, 60_000)
  const overrideDuration = probeDuration(overrideDone.outputPath)
  if (overrideDuration < 3) {
    throw new Error(`manual override output invalid: ${overrideDuration}`)
  }
  serveWrongKey = false

  // --- 9. 设置弹窗主题与布局溢出检查 ---
  await page.locator('header button[aria-label="设置"]').click()
  let settingsDialog = page.getByRole('dialog')
  await settingsDialog.locator('select').nth(0).selectOption('dark')
  await settingsDialog.getByRole('button', { name: '保存设置' }).click()
  await page.waitForFunction(
    () => document.documentElement.classList.contains('dark'),
    null,
    { timeout: 5_000 }
  )
  await page.locator('header button[aria-label="设置"]').click()
  settingsDialog = page.getByRole('dialog')
  await settingsDialog.locator('select').nth(0).selectOption('system')
  await settingsDialog.getByRole('button', { name: '保存设置' }).click()

  const layout = await page.evaluate(() => {
    const root = document.querySelector('#app > div')
    return {
      innerWidth: window.innerWidth,
      scrollWidth: document.documentElement.scrollWidth,
      bodyScrollWidth: document.body.scrollWidth,
      scrollX: window.scrollX,
      rootScrollLeft: root?.scrollLeft ?? 0,
      rootScrollWidth: root?.scrollWidth ?? 0,
      rootClientWidth: root?.clientWidth ?? 0
    }
  })
  if (
    layout.scrollWidth > layout.innerWidth + 1 ||
    layout.bodyScrollWidth > layout.innerWidth + 1 ||
    layout.scrollX > 0 ||
    layout.rootScrollLeft > 0 ||
    layout.rootScrollWidth > layout.rootClientWidth + 1
  ) {
    throw new Error(`horizontal overflow detected: ${JSON.stringify(layout)}`)
  }

  await selectTask(tweetTaskId)
  await app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows()[0].setSize(1080, 720)
  })
  await page.waitForTimeout(500)
  const smallLayout = await page.evaluate(() => {
    const root = document.querySelector('#app > div')
    return {
      innerWidth: window.innerWidth,
      innerHeight: window.innerHeight,
      scrollWidth: document.documentElement.scrollWidth,
      scrollHeight: document.documentElement.scrollHeight,
      rootScrollLeft: root?.scrollLeft ?? 0,
      rootScrollWidth: root?.scrollWidth ?? 0,
      rootClientWidth: root?.clientWidth ?? 0
    }
  })
  if (
    smallLayout.scrollWidth > smallLayout.innerWidth + 1 ||
    smallLayout.rootScrollLeft > 0 ||
    smallLayout.rootScrollWidth > smallLayout.rootClientWidth + 1
  ) {
    throw new Error(
      `small-window horizontal overflow: ${JSON.stringify(smallLayout)}`
    )
  }
  await page.screenshot({ path: '/tmp/m3u8-agent-1080.png' })
  await app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows()[0].setSize(1440, 920)
  })
  await page.waitForTimeout(300)

  // --- 10. 移除已结束任务 ---
  await selectTask(hlsTaskId)
  await page.locator('[data-testid="task-detail"] [data-testid="task-remove"]').click()
  await page.waitForFunction(
    (id) => {
      const item = document.querySelector(
        `[data-testid="task-item"][data-task-id="${id}"]`
      )
      return !item
    },
    hlsTaskId,
    { timeout: 10_000 }
  )
  if ((await findTask(hlsTaskId)) !== undefined) {
    throw new Error('removed task is still present in the task list')
  }

  if (!tweetUserAgent) {
    throw new Error('tweet-result request had an empty User-Agent')
  }

  // --- 11. 视频号任务：UI 登录态、解析、下载与本地播放 ---
  await app.evaluate(({ net }, fixtureBase) => {
    const fetch = net.fetch.bind(net)
    const paths = new Set([
      'https://v.mtotech.com/api/resolve',
      'https://yuanbao.tencent.com/api/weixin/get_parse_result',
      'https://channels.weixin.qq.com/finder-preview/api/feed/get_feed_info',
      'https://finder.video.qq.com/channels-fixture.mp4'
    ])
    net.fetch = async (input, init) => {
      const url = new URL(input)
      if (paths.has(url.origin + url.pathname)) {
        try {
          const headers = new Headers(init.headers)
          if (url.hostname === 'v.mtotech.com') {
            if (headers.has('cookie') || headers.has('authorization') || init.credentials !== 'omit' || init.cache !== 'no-store') {
              throw new Error('third-party resolver request included credentials or allowed caching')
            }
            return await fetch(fixtureBase + url.pathname, init)
          }
          const referer = new URL(headers.get('referer'))
          const media = url.hostname === 'finder.video.qq.com'
          const expectedReferer = media ? 'https://channels.weixin.qq.com' : url.origin
          if (referer.origin !== expectedReferer || (!media && headers.get('origin') !== url.origin)) {
            throw new Error('unexpected Origin or Referer')
          }
          // Chromium 拒绝将 HTTPS Referer 发送给本地 HTTP fixture。
          headers.set('referer', fixtureBase + referer.pathname + referer.search)
          if (headers.has('origin')) headers.set('origin', fixtureBase)
          return await fetch(fixtureBase + url.pathname + url.search, { ...init, headers })
        } catch (error) {
          console.error('Channels fixture request failed:', url.pathname, error.message)
          throw error
        }
      }
      return fetch(input, init)
    }
  }, baseUrl)
  const channelsInput = page.locator('input[placeholder*=\"m3u8\"]')
  await channelsInput.fill(`微信视频号分享 ${channelsShare}`)
  const defaultChannelsResolver = page.getByLabel('视频号解析方式')
  if (await defaultChannelsResolver.inputValue() !== 'mtotech') {
    throw new Error('Video Channels did not default to the third-party resolver')
  }
  await defaultChannelsResolver.selectOption('yuanbao')
  await page.getByRole('button', { name: '解析链接' }).click()
  const channelsTask = await waitForNewTask(channelsShare, new Set())
  const needsLogin = await waitForTaskStatus(channelsTask.taskId, 'failed', 10_000)
  if (!needsLogin.error?.includes('元宝 Cookie')) {
    throw new Error('Channels did not request a Yuanbao Cookie')
  }
  await page.getByRole('button', { name: /^请求头/ }).click()
  await page.getByLabel('元宝 Cookie', { exact: true }).fill(yuanbaoCookie)
  await page.getByRole('button', { name: '应用请求头' }).click()
  await page.getByRole('dialog').waitFor({ state: 'hidden' })
  await page.locator('[data-testid="task-retry"]').click()
  await waitFor(async () => {
    const task = await findTask(channelsTask.taskId)
    return task?.status === 'failed' && task.error?.includes('MP4 校验失败')
  }, 30_000)
  const invalidChannels = await findTask(channelsTask.taskId)
  if (await fileExists(invalidChannels.outputPath)) {
    throw new Error('Channels saved an MP4 containing only a file header')
  }
  const requestsBeforeRetry = channelsMediaRequests
  serveInvalidChannelsMp4 = false
  await page.locator('[data-testid="task-retry"]').click()
  const channelsDone = await waitForTaskDone(channelsTask.taskId, 30_000).catch((error) => {
    throw new Error(error.message + '\n' + mainLogs.filter((line) => line.includes('Channels fixture request failed')).join(''))
  })
  await page.waitForSelector('text=视频号本地样本', { timeout: 10_000 })
  await page.waitForSelector('text=视频号样本作者', { timeout: 10_000 })
  const channelsDuration = probeDuration(channelsDone.outputPath)
  if (channelsDuration < 3 || (await stat(channelsDone.outputPath)).size !== tweetSourceSize) {
    throw new Error('Channels output differs from the MP4 fixture')
  }
  if (channelsMediaRequests !== requestsBeforeRetry + 2) {
    throw new Error('Channels did not request both the media probe and transfer again')
  }
  const savedCookies = await app.evaluate(async ({ session }, details) => {
    const cookies = session.defaultSession.cookies
    await cookies.flushStore()
    return (await cookies.get(details)).length
  }, { url: baseUrl, name: channelsResponseCookie })
  if (savedCookies !== 0) {
    throw new Error('Channels persisted a Cookie returned by the fixture')
  }
  await page.locator('[data-testid="task-play-local"]').click()
  await page.waitForFunction(
    () => document.querySelector('video')?.src.startsWith('m3u8-media://'),
    null,
    { timeout: 10_000 }
  )

  // --- 12. 视频号免元宝方式 ---
  if (mtotechRequests !== 0) {
    throw new Error('Default Yuanbao tasks contacted the third-party resolver')
  }
  const linkInput = page.locator('input[placeholder*="微信视频号"]')
  const resolverSelect = page.getByLabel('视频号解析方式')
  await linkInput.fill(`免元宝测试 ${mtotechShare}?tracking=fixture`)
  if (await resolverSelect.inputValue() !== 'mtotech') {
    throw new Error('Video Channels did not default to the third-party resolver')
  }
  await resolverSelect.selectOption('mtotech')
  await page.getByText(/该服务可能记录链接/).waitFor()
  await page.getByRole('button', { name: '解析链接' }).click()
  const mtotechTask = await waitForNewTask(mtotechShare, new Set())
  const mtotechDone = await waitForTaskDone(mtotechTask.taskId, 30_000).catch((error) => {
    throw new Error(error.message + '\n' + mainLogs.filter((line) => line.includes('Channels fixture request failed')).join(''))
  })
  await page.getByText('免元宝本地样本', { exact: true }).waitFor()
  const mtotechDuration = probeDuration(mtotechDone.outputPath)
  if (mtotechRequests !== 1 || mtotechDuration < 3 || (await stat(mtotechDone.outputPath)).size !== tweetSourceSize) {
    throw new Error('Third-party resolver did not produce the expected MP4')
  }
  await linkInput.fill(channelsShare)
  if (await resolverSelect.inputValue() !== 'mtotech') {
    throw new Error('The next share did not default to third-party resolution')
  }

  // --- 13. 抖音分享视频：分享页解析、原画直链、刷新重试与本地播放 ---
  await app.evaluate(({ net }, fixtureBase) => {
    const fetch = net.fetch.bind(net)
    net.fetch = async (input, init) => {
      const url = new URL(input)
      const headers = new Headers(init.headers)
      if (url.hostname === 'www.iesdouyin.com' && url.pathname === '/share/video/7717680352180866358/') {
        if (
          headers.has('cookie') ||
          headers.has('authorization') ||
          init.credentials !== 'omit' ||
          init.cache !== 'no-store' ||
          !(headers.get('user-agent') || '').includes('iPhone')
        ) {
          throw new Error('Douyin share page request included credentials, allowed caching or desktop UA')
        }
        return await fetch(fixtureBase + '/douyin-share.html', init)
      }
      if (url.hostname === 'www.douyin.com' && url.pathname === '/aweme/v1/play/') {
        if (headers.has('cookie') || headers.has('authorization') || init.credentials !== 'omit' || init.cache !== 'no-store') {
          throw new Error('Douyin play request included credentials or allowed caching')
        }
        if (url.searchParams.get('ratio') !== 'default' || url.searchParams.get('video_id') !== 'douyinfixture') {
          throw new Error('Douyin play request did not use the original quality play URL')
        }
        return await fetch(fixtureBase + '/douyin-play.mp4' + url.search, init)
      }
      return fetch(input, init)
    }
  }, baseUrl)
  const douyinTargetPath = join(downloadsDir, `抖音_${douyinAwemeId}.mp4`)
  await page.locator('input[placeholder*="m3u8"]').fill(`复制打开抖音 ${douyinVideoLink}`)
  await page.getByRole('button', { name: '解析链接' }).click()
  const douyinTask = await waitForNewTask(douyinVideoLink, new Set())
  const douyinFailed = await waitForTaskStatus(douyinTask.taskId, 'failed', 30_000)
  if (douyinFailed.error?.includes('Douyin')) {
    throw new Error(douyinFailed.error)
  }
  if (douyinShareRequests !== 1 || douyinPlayRequests < 1) {
    throw new Error('Douyin task did not request the share page and play URL')
  }
  if (await fileExists(douyinTargetPath)) {
    throw new Error('Douyin task saved a file after failed downloads')
  }
  douyinFailPlay = false
  await page.locator('[data-testid="task-retry"]').click()
  const douyinDone = await waitForTaskDone(douyinTask.taskId, 60_000)
  await page.waitForSelector('text=抖音本地样本', { timeout: 10_000 })
  await page.waitForSelector('text=抖音样本作者', { timeout: 10_000 })
  const douyinDuration = probeDuration(douyinDone.outputPath)
  if (
    douyinDone.outputPath !== douyinTargetPath ||
    douyinDuration < 3 ||
    (await stat(douyinDone.outputPath)).size !== tweetSourceSize
  ) {
    throw new Error('Douyin output differs from the MP4 fixture')
  }
  if (douyinShareRequests !== 2) {
    throw new Error('Douyin retry did not refresh the play URL through the share page')
  }
  await page.locator('[data-testid="task-play-local"]').click()
  await page.waitForFunction(
    () => document.querySelector('video')?.src.startsWith('m3u8-media://'),
    null,
    { timeout: 10_000 }
  )

  await page.evaluate(async (settings) => {
    await window.api.updateSettings({
      theme: settings.theme,
      networkMode: settings.networkMode,
      concurrency: settings.concurrency,
      outputDir: settings.outputDir,
      listDensity: settings.listDensity
    })
  }, originalSettings)
  originalSettings = null

  console.log(
    JSON.stringify(
      {
        ok: true,
        outputPath,
        outputBytes: outputInfo.size,
        duration,
        tweetPath,
        tweetBytes: tweetInfo.size,
        tweetDuration,
        tweetStreams,
        channelsDuration,
        mtotechDuration,
        douyinPath: douyinDone.outputPath,
        douyinDuration,
        douyinShareRequests,
        douyinPlayRequests,
        fmp4Path,
        fmp4Duration,
        concurrentTweetPath: concurrentTweetDone.outputPath,
        concurrentTweetBytes: concurrentTweetInfo.size,
        survivorPath: survivorDone.outputPath,
        survivorBytes: survivorSize,
        lifecyclePath: lifecycleDone.outputPath,
        lifecycleDuration,
        tweetPausePath: tweetPauseDone.outputPath,
        tweetPauseDuration,
        tweetPauseBytes: tweetPauseSize,
        tweet200Path: tweet200Done.outputPath,
        tweet200Bytes: tweet200Size,
        overridePath: overrideDone.outputPath,
        overrideDuration,
        tweetSourceBytes: tweetSourceSize,
        tweet2SourceBytes: tweet2SourceSize,
        tweetRangeStarts,
        tweetUserAgentPresent: Boolean(tweetUserAgent),
        sawBothDownloading,
        layout,
        smallLayout,
        consoleErrors
      },
      null,
      2
    )
  )
} finally {
  if (originalSettings && !page.isClosed()) {
    await page
      .evaluate(async (settings) => {
        await window.api.updateSettings({
          theme: settings.theme,
          networkMode: settings.networkMode,
          concurrency: settings.concurrency,
          outputDir: settings.outputDir,
          listDensity: settings.listDensity
        })
      }, originalSettings)
      .catch(() => {})
  }
  await app.close().catch(() => {})
  await new Promise((resolve) => server.close(resolve))
  await rm(fixtureDir, { recursive: true, force: true })
}

function run(command, args) {
  const result = spawnSync(command, args, {
    encoding: 'utf8',
    maxBuffer: 10 * 1024 * 1024
  })
  if (result.status !== 0) {
    throw new Error(
      `${command} failed (${result.status}): ${result.stderr || ''}`
    )
  }
  return result.stdout || ''
}

async function waitFor(check, timeoutMs) {
  const started = Date.now()
  while (Date.now() - started < timeoutMs) {
    if (await check()) {
      return
    }
    await new Promise((resolve) => setTimeout(resolve, 250))
  }
  throw new Error('timed out waiting for condition')
}

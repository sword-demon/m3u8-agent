import { spawnSync } from 'node:child_process'
import { createServer } from 'node:http'
import { mkdtemp, rm, stat, writeFile } from 'node:fs/promises'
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
const tweetRangeStarts = []
const tweetId = '1900000000000000001'
const tweetStatusUrl = `https://x.com/fixtureuser/status/${tweetId}`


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
const app = await electron.launch({
  ...(executablePath
    ? { executablePath, args: [] }
    : { args: ['.'] }),
  env: {
    ...process.env,
    ELECTRON_DISABLE_SECURITY_WARNINGS: '1',
    M3U8_AGENT_E2E: '1',
    M3U8_AGENT_TWITTER_API_BASE: baseUrl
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

try {
  await page.waitForSelector('text=M3U8 Agent')
  await page.getByRole('button', { name: /请求头/ }).click()
  await page.locator('input[placeholder="https://example.com/"]').fill(referer)
  await page.getByRole('button', { name: '应用请求头' }).click()
  await page.locator('input[placeholder*="m3u8"]').fill(`${baseUrl}/master.m3u8`)
  await page.getByRole('button', { name: '解析链接' }).click()
  await page.waitForSelector('h2', { timeout: 15_000 })

  await page.getByRole('tab', { name: /切片/ }).click()
  await page.waitForSelector('text=Segment 1', { timeout: 15_000 })
  await page.getByText('Segment 1', { exact: true }).click()
  await page.waitForSelector('text=Media Sequence', { timeout: 5_000 })
  await page.waitForTimeout(1_000)
  await page.screenshot({ path: '/tmp/m3u8-agent-segments.png' })

  await page.getByRole('tab', { name: /密钥与请求/ }).click()
  await page.waitForSelector('text=Content Key', { timeout: 15_000 })
  const revealButton = page.getByRole('button', { name: '显示密钥' }).first()
  if (await revealButton.count()) {
    await revealButton.click()
  }
  await page.waitForSelector(`text=${KEY_HEX}`, { timeout: 10_000 })
  await page.waitForTimeout(1_000)
  await page.screenshot({ path: '/tmp/m3u8-agent-keys.png' })

  await page.getByRole('tab', { name: /预览/ }).click()
  await page.waitForSelector('video', { timeout: 10_000 })
  await page.waitForTimeout(1_500)
  const previewError = await page
    .getByText('预览失败', { exact: true })
    .count()
  if (previewError > 0) {
    const previewDetail = await page
      .getByText('预览失败', { exact: true })
      .locator('xpath=..')
      .innerText()
      .catch(() => '')
    await page.screenshot({ path: '/tmp/m3u8-agent-preview-fail.png' })
    throw new Error(
      `HLS preview failed\n${previewDetail}\nconsole=${JSON.stringify(
        consoleErrors
      )}\nmain=${mainLogs.join('').slice(-4000)}`
    )
  }

  const outputPath = join(fixtureDir, 'smoke-output.mp4')
  await app.evaluate(
    ({ dialog }, filePath) => {
      dialog.showSaveDialog = async () => ({
        canceled: false,
        filePath
      })
    },
    outputPath
  )
  await page.getByRole('button', { name: '开始下载' }).click()

  await waitFor(async () => {
    const snapshot = await page.evaluate(
      async () => await window.api.getDownloadSnapshot()
    )
    if (snapshot.status === 'failed' || snapshot.status === 'cancelled') {
      throw new Error(snapshot.error || `download ${snapshot.status}`)
    }
    return snapshot.status === 'completed'
  }, 60_000)

  const outputInfo = await stat(outputPath)
  if (outputInfo.size <= 0) {
    throw new Error('output MP4 is empty')
  }
  const probe = run('ffprobe', [
    '-v',
    'error',
    '-show_entries',
    'format=duration',
    '-of',
    'default=nw=1:nk=1',
    outputPath
  ])
  const duration = Number(probe.trim())
  if (!Number.isFinite(duration) || duration < 3) {
    throw new Error(`unexpected MP4 duration: ${probe}`)
  }

  await page.waitForSelector('text=已完成', { timeout: 15_000 })
  await page.getByRole('button', { name: '在应用内播放' }).click()
  await page.waitForFunction(
    () => document.querySelector('video')?.src.startsWith('m3u8-media://'),
    null,
    { timeout: 10_000 }
  )
  await page.screenshot({ path: '/tmp/m3u8-agent-e2e.png' })

  const inspectResult = await page.evaluate(
    async ({ url, referer }) =>
      await window.api.inspect({
        url,
        headers: { referer }
      }),
    { url: `${baseUrl}/master.m3u8`, referer }
  )
  const compatiblePath = join(fixtureDir, 'smoke-compatible.mp4')
  await page.evaluate(
    async ({ sessionId, outputPath }) =>
      await window.api.startDownload({
        sessionId,
        outputPath,
        concurrency: 2,
        transcodeMode: 'compatible'
      }),
    { sessionId: inspectResult.sessionId, outputPath: compatiblePath }
  )
  await waitFor(async () => {
    const snapshot = await page.evaluate(
      async () => await window.api.getDownloadSnapshot()
    )
    if (snapshot.status === 'failed' || snapshot.status === 'cancelled') {
      throw new Error(snapshot.error || `transcode ${snapshot.status}`)
    }
    return snapshot.status === 'completed'
  }, 90_000)
  const compatibleInfo = await stat(compatiblePath)
  const codecs = run('ffprobe', [
    '-v',
    'error',
    '-show_entries',
    'stream=codec_name',
    '-of',
    'csv=p=0',
    compatiblePath
  ])
    .trim()
    .split(/\s+/)
  if (!codecs.includes('h264') || !codecs.includes('aac')) {
    throw new Error(`unexpected transcode codecs: ${codecs.join(',')}`)
  }

  serveWrongKey = true
  const wrongKeyResult = await page.evaluate(
    async ({ url, referer }) =>
      await window.api.inspect({
        url,
        headers: { referer }
      }),
    { url: `${baseUrl}/master.m3u8`, referer }
  )
  if (wrongKeyResult.keys.some((key) => key.keyHex === KEY_HEX)) {
    throw new Error('fixture did not return the intentionally wrong key')
  }
  const overriddenResult = await page.evaluate(
    async ({ sessionId, keyUri, keyHex }) =>
      await window.api.setKeyOverrides({
        sessionId,
        overrides: [{ keyUri, keyHex }]
      }),
    {
      sessionId: wrongKeyResult.sessionId,
      keyUri: wrongKeyResult.keys[0].uri,
      keyHex: KEY_HEX
    }
  )
  if (!overriddenResult.keys.every((key) => key.overridden)) {
    throw new Error('manual key override was not applied to all keys')
  }
  const overridePath = join(fixtureDir, 'smoke-override.mp4')
  await page.evaluate(
    async ({ sessionId, outputPath }) =>
      await window.api.startDownload({
        sessionId,
        outputPath,
        concurrency: 2,
        transcodeMode: 'remux'
      }),
    { sessionId: wrongKeyResult.sessionId, outputPath: overridePath }
  )
  await waitFor(async () => {
    const snapshot = await page.evaluate(
      async () => await window.api.getDownloadSnapshot()
    )
    if (snapshot.status === 'failed' || snapshot.status === 'cancelled') {
      throw new Error(snapshot.error || `override ${snapshot.status}`)
    }
    return snapshot.status === 'completed'
  }, 60_000)
  const overrideDuration = Number(
    run('ffprobe', [
      '-v',
      'error',
      '-show_entries',
      'format=duration',
      '-of',
      'default=nw=1:nk=1',
      overridePath
    ])
  )
  if (!Number.isFinite(overrideDuration) || overrideDuration < 3) {
    throw new Error(`manual override output invalid: ${overrideDuration}`)
  }
  serveWrongKey = false

  segmentDelayMs = 700
  const lifecycleResult = await page.evaluate(
    async ({ url, referer }) =>
      await window.api.inspect({
        url,
        headers: { referer }
      }),
    { url: `${baseUrl}/master.m3u8`, referer }
  )
  const lifecyclePath = join(fixtureDir, 'smoke-pause-resume.mp4')
  await page.evaluate(
    async ({ sessionId, outputPath }) =>
      await window.api.startDownload({
        sessionId,
        outputPath,
        concurrency: 1,
        transcodeMode: 'remux'
      }),
    { sessionId: lifecycleResult.sessionId, outputPath: lifecyclePath }
  )
  await waitFor(async () => {
    const snapshot = await page.evaluate(
      async () => await window.api.getDownloadSnapshot()
    )
    return snapshot.status === 'downloading' && snapshot.totalSegments > 0
  }, 10_000)
  await page.evaluate(async () => await window.api.pauseDownload())
  const pausedSnapshot = await page.evaluate(
    async () => await window.api.getDownloadSnapshot()
  )
  if (pausedSnapshot.status !== 'paused') {
    throw new Error(`pause did not settle: ${pausedSnapshot.status}`)
  }
  if (pausedSnapshot.completedSegments >= pausedSnapshot.totalSegments) {
    throw new Error('pause finished before it could be observed')
  }
  await page.evaluate(async () => await window.api.resumeDownload())
  await waitFor(async () => {
    const snapshot = await page.evaluate(
      async () => await window.api.getDownloadSnapshot()
    )
    if (snapshot.status === 'failed' || snapshot.status === 'cancelled') {
      throw new Error(snapshot.error || `resume ${snapshot.status}`)
    }
    return snapshot.status === 'completed'
  }, 60_000)
  const lifecycleDuration = Number(
    run('ffprobe', [
      '-v',
      'error',
      '-show_entries',
      'format=duration',
      '-of',
      'default=nw=1:nk=1',
      lifecyclePath
    ])
  )
  if (!Number.isFinite(lifecycleDuration) || lifecycleDuration < 3) {
    throw new Error(`pause/resume output invalid: ${lifecycleDuration}`)
  }

  const cancelPath = join(fixtureDir, 'smoke-cancelled.mp4')
  await page.evaluate(
    async ({ sessionId, outputPath }) =>
      await window.api.startDownload({
        sessionId,
        outputPath,
        concurrency: 1,
        transcodeMode: 'remux'
      }),
    { sessionId: lifecycleResult.sessionId, outputPath: cancelPath }
  )
  await waitFor(async () => {
    const snapshot = await page.evaluate(
      async () => await window.api.getDownloadSnapshot()
    )
    return snapshot.status === 'downloading'
  }, 10_000)
  await page.evaluate(async () => await window.api.cancelDownload())
  const cancelledSnapshot = await page.evaluate(
    async () => await window.api.getDownloadSnapshot()
  )
  if (cancelledSnapshot.status !== 'cancelled') {
    throw new Error(`cancel did not settle: ${cancelledSnapshot.status}`)
  }
  const cancelledExists = await stat(cancelPath)
    .then(() => true)
    .catch(() => false)
  if (cancelledExists) {
    throw new Error('cancelled download left a final output file')
  }
  segmentDelayMs = 0

  const fmp4Result = await page.evaluate(
    async ({ url, referer }) =>
      await window.api.inspect({
        url,
        headers: { referer }
      }),
    { url: `${baseUrl}/fmp4-master.m3u8`, referer }
  )
  if (fmp4Result.container !== 'fmp4' || !fmp4Result.segments[0]?.map) {
    throw new Error('fMP4 fixture was not recognized')
  }
  const fmp4Path = join(fixtureDir, 'smoke-fmp4.mp4')
  await page.evaluate(
    async ({ sessionId, outputPath }) =>
      await window.api.startDownload({
        sessionId,
        outputPath,
        concurrency: 2,
        transcodeMode: 'remux'
      }),
    { sessionId: fmp4Result.sessionId, outputPath: fmp4Path }
  )
  await waitFor(async () => {
    const snapshot = await page.evaluate(
      async () => await window.api.getDownloadSnapshot()
    )
    if (snapshot.status === 'failed' || snapshot.status === 'cancelled') {
      throw new Error(snapshot.error || `fmp4 ${snapshot.status}`)
    }
    return snapshot.status === 'completed'
  }, 60_000)
  const fmp4Duration = Number(
    run('ffprobe', [
      '-v',
      'error',
      '-show_entries',
      'format=duration',
      '-of',
      'default=nw=1:nk=1',
      fmp4Path
    ])
  )
  if (!Number.isFinite(fmp4Duration) || fmp4Duration < 3) {
    throw new Error(`fMP4 output invalid: ${fmp4Duration}`)
  }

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

  await app.evaluate(({ BrowserWindow }) => {
    const window = BrowserWindow.getAllWindows()[0]
    window.setSize(1080, 720)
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

  // --- Twitter / X 推文视频 ---
  await app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows()[0].setSize(1440, 920)
  })
  await page.waitForTimeout(400)

  const inspectErrorMessage = async (target) =>
    page.evaluate(async (tweetUrl) => {
      try {
        await window.api.inspectTweet({ url: tweetUrl })
        return ''
      } catch (error) {
        return String(error && error.message ? error.message : error)
      }
    }, target)

  if (!(await inspectErrorMessage('https://x.com/fixtureuser/status/404')).includes('推文不存在')) {
    throw new Error('404 tweet was not mapped to 推文不存在')
  }
  if (!(await inspectErrorMessage('https://x.com/fixtureuser/status/9999')).includes('已被作者删除')) {
    throw new Error('deleted tweet was not mapped to 已被作者删除')
  }
  if (!(await inspectErrorMessage('https://x.com/fixtureuser/status/7777')).includes('不包含视频')) {
    throw new Error('media-less tweet was not mapped to 不包含视频')
  }

  await page.locator('input[placeholder*="m3u8"]').fill(tweetStatusUrl)
  await page.getByRole('button', { name: '解析链接' }).click()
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
  await page
    .locator('[data-testid="twitter-variant-select"]')
    .selectOption(tweetVariantOptions[1].value)
  await page.waitForTimeout(200)

  const tweetPath = join(fixtureDir, 'smoke-tweet.mp4')
  await app.evaluate(
    ({ dialog }, filePath) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath })
    },
    tweetPath
  )
  await page.getByRole('button', { name: '开始下载' }).click()
  await waitFor(async () => {
    const snapshot = await page.evaluate(
      async () => await window.api.getTwitterDownloadSnapshot()
    )
    if (snapshot.status === 'failed' || snapshot.status === 'cancelled') {
      throw new Error(snapshot.error || `tweet download ${snapshot.status}`)
    }
    return snapshot.status === 'completed'
  }, 60_000)

  const tweetInfo = await stat(tweetPath)
  if (tweetInfo.size <= 0) {
    throw new Error('tweet MP4 is empty')
  }
  const tweetProbe = run('ffprobe', [
    '-v',
    'error',
    '-show_entries',
    'format=duration',
    '-of',
    'default=nw=1:nk=1',
    tweetPath
  ])
  const tweetDuration = Number(tweetProbe.trim())
  if (!Number.isFinite(tweetDuration) || tweetDuration < 3) {
    throw new Error(`unexpected tweet MP4 duration: ${tweetProbe}`)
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

  await page.waitForSelector('text=已完成', { timeout: 15_000 })
  await page.getByRole('button', { name: '在应用内播放' }).click()
  await page.waitForFunction(
    () => document.querySelector('video')?.src.startsWith('m3u8-media://'),
    null,
    { timeout: 10_000 }
  )
  await page.screenshot({ path: '/tmp/m3u8-agent-twitter.png' })

  const tweetSourcePath = join(fixtureDir, 'tweet.mp4')
  const tweet2SourcePath = join(fixtureDir, 'tweet2.mp4')
  const tweetSourceSize = (await stat(tweetSourcePath)).size
  const tweet2SourceSize = (await stat(tweet2SourcePath)).size
  if (tweetInfo.size !== tweetSourceSize) {
    throw new Error(
      `first tweet download size ${tweetInfo.size} != source ${tweetSourceSize}`
    )
  }

  // B1: completed 之后在同一会话切换到第 2 个媒体并再次下载（全程走 UI）
  await page.locator('[data-testid="twitter-media-2"]').click()
  await page.waitForFunction(
    () => {
      const bar = document.querySelector(
        '[data-testid="twitter-download-bar"]'
      )
      return Boolean(bar && bar.textContent?.includes('待开始'))
    },
    null,
    { timeout: 10_000 }
  )
  if ((await page.getByRole('button', { name: '在应用内播放' }).count()) !== 0) {
    throw new Error('stale play button after switching media')
  }
  if ((await page.getByRole('button', { name: '开始下载' }).count()) !== 1) {
    throw new Error('start button did not reappear after switching media')
  }
  const tweetBarText = await page
    .locator('[data-testid="twitter-download-bar"]')
    .innerText()
  if (tweetBarText.includes('smoke-tweet.mp4')) {
    throw new Error('download bar still shows the previous output path')
  }

  const media2Options = await page
    .locator('[data-testid="twitter-variant-select"] option')
    .evaluateAll((options) =>
      options.map((option) => ({
        value: option.value,
        label: option.textContent || ''
      }))
    )
  if (media2Options.length !== 2 || !/1280/.test(media2Options[0].label)) {
    throw new Error(
      `unexpected media#2 variants: ${JSON.stringify(media2Options)}`
    )
  }
  await page
    .locator('[data-testid="twitter-variant-select"]')
    .selectOption(media2Options[1].value)
  await page.waitForTimeout(150)

  const tweet2Path = join(fixtureDir, 'smoke-tweet-2nd.mp4')
  await app.evaluate(
    ({ dialog }, filePath) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath })
    },
    tweet2Path
  )
  await page.getByRole('button', { name: '开始下载' }).click()
  await waitFor(async () => {
    const snapshot = await page.evaluate(
      async () => await window.api.getTwitterDownloadSnapshot()
    )
    if (snapshot.status === 'failed' || snapshot.status === 'cancelled') {
      throw new Error(snapshot.error || `second tweet download ${snapshot.status}`)
    }
    return snapshot.status === 'completed'
  }, 60_000)
  const tweet2Info = await stat(tweet2Path)
  if (tweet2Info.size !== tweet2SourceSize) {
    throw new Error(
      `second tweet download size ${tweet2Info.size} != source ${tweet2SourceSize}`
    )
  }
  const tweet2Duration = Number(
    run('ffprobe', [
      '-v',
      'error',
      '-show_entries',
      'format=duration',
      '-of',
      'default=nw=1:nk=1',
      tweet2Path
    ]).trim()
  )
  if (!Number.isFinite(tweet2Duration) || tweet2Duration < 2.5) {
    throw new Error(`unexpected second tweet duration: ${tweet2Duration}`)
  }

  await app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows()[0].setSize(1080, 720)
  })
  await page.waitForTimeout(400)
  const tweetSmallLayout = await page.evaluate(() => {
    const root = document.querySelector('#app > div')
    return {
      innerWidth: window.innerWidth,
      innerHeight: window.innerHeight,
      scrollWidth: document.documentElement.scrollWidth,
      rootScrollLeft: root?.scrollLeft ?? 0,
      rootScrollWidth: root?.scrollWidth ?? 0,
      rootClientWidth: root?.clientWidth ?? 0
    }
  })
  if (
    tweetSmallLayout.scrollWidth > tweetSmallLayout.innerWidth + 1 ||
    tweetSmallLayout.rootScrollLeft > 0 ||
    tweetSmallLayout.rootScrollWidth > tweetSmallLayout.rootClientWidth + 1
  ) {
    throw new Error(
      `tweet panel small-window overflow: ${JSON.stringify(tweetSmallLayout)}`
    )
  }
  await page.screenshot({ path: '/tmp/m3u8-agent-twitter-1080.png' })
  await app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows()[0].setSize(1440, 920)
  })
  await page.waitForTimeout(300)

  const tweetDetail = await page.evaluate(
    async (tweetUrl) => await window.api.inspectTweet({ url: tweetUrl }),
    tweetStatusUrl
  )
  const tweetVariantUrl = tweetDetail.media[0].variants[0].url

  const tweetPausePath = join(fixtureDir, 'smoke-tweet-pause.mp4')
  tweetChunkDelayMs = 150
  await page.evaluate(
    async ({ variantUrl, outputPath }) =>
      await window.api.startTwitterDownload({ variantUrl, outputPath }),
    { variantUrl: tweetVariantUrl, outputPath: tweetPausePath }
  )
  await waitFor(async () => {
    const snapshot = await page.evaluate(
      async () => await window.api.getTwitterDownloadSnapshot()
    )
    return snapshot.status === 'downloading' && snapshot.bytesDownloaded > 0
  }, 10_000)
  await page.evaluate(async () => await window.api.pauseTwitterDownload())
  const tweetPaused = await page.evaluate(
    async () => await window.api.getTwitterDownloadSnapshot()
  )
  if (tweetPaused.status !== 'paused') {
    throw new Error(`tweet pause did not settle: ${tweetPaused.status}`)
  }
  const tweetPartSize = await stat(`${tweetPausePath}.part`)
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
  await page.evaluate(async () => await window.api.resumeTwitterDownload())
  await waitFor(async () => {
    const snapshot = await page.evaluate(
      async () => await window.api.getTwitterDownloadSnapshot()
    )
    if (snapshot.status === 'failed' || snapshot.status === 'cancelled') {
      throw new Error(snapshot.error || `tweet resume ${snapshot.status}`)
    }
    return snapshot.status === 'completed'
  }, 60_000)
  const tweetPauseDuration = Number(
    run('ffprobe', [
      '-v',
      'error',
      '-show_entries',
      'format=duration',
      '-of',
      'default=nw=1:nk=1',
      tweetPausePath
    ]).trim()
  )
  if (!Number.isFinite(tweetPauseDuration) || tweetPauseDuration < 3) {
    throw new Error(`tweet pause/resume output invalid: ${tweetPauseDuration}`)
  }
  if (tweetRangeStarts.length === 0) {
    throw new Error('tweet resume did not issue a ranged request')
  }
  const tweetPauseSize = (await stat(tweetPausePath)).size
  if (tweetPauseSize !== tweetSourceSize) {
    throw new Error(
      `resumed tweet size ${tweetPauseSize} != source ${tweetSourceSize}`
    )
  }

  const tweetCancelPath = join(fixtureDir, 'smoke-tweet-cancelled.mp4')
  await page.evaluate(
    async ({ variantUrl, outputPath }) =>
      await window.api.startTwitterDownload({ variantUrl, outputPath }),
    { variantUrl: tweetVariantUrl, outputPath: tweetCancelPath }
  )
  await waitFor(async () => {
    const snapshot = await page.evaluate(
      async () => await window.api.getTwitterDownloadSnapshot()
    )
    return snapshot.status === 'downloading' && snapshot.bytesDownloaded > 0
  }, 10_000)
  await page.evaluate(async () => await window.api.cancelTwitterDownload())
  const tweetCancelled = await page.evaluate(
    async () => await window.api.getTwitterDownloadSnapshot()
  )
  if (tweetCancelled.status !== 'cancelled') {
    throw new Error(`tweet cancel did not settle: ${tweetCancelled.status}`)
  }
  const tweetCancelLeftover = await stat(tweetCancelPath)
    .then(() => true)
    .catch(() => false)
  const tweetPartLeftover = await stat(`${tweetCancelPath}.part`)
    .then(() => true)
    .catch(() => false)
  if (tweetCancelLeftover || tweetPartLeftover) {
    throw new Error('cancelled tweet download left files behind')
  }

  // 服务端忽略 Range 返回 200：暂停后继续会截断重写，最终字节数必须与源文件一致。
  tweetIgnoreRange = true
  const tweet200Path = join(fixtureDir, 'smoke-tweet-200.mp4')
  const rangeStartsBefore = tweetRangeStarts.length
  await page.evaluate(
    async ({ variantUrl, outputPath }) =>
      await window.api.startTwitterDownload({ variantUrl, outputPath }),
    { variantUrl: tweetVariantUrl, outputPath: tweet200Path }
  )
  await waitFor(async () => {
    const snapshot = await page.evaluate(
      async () => await window.api.getTwitterDownloadSnapshot()
    )
    return snapshot.status === 'downloading' && snapshot.bytesDownloaded > 0
  }, 10_000)
  await page.evaluate(async () => await window.api.pauseTwitterDownload())
  await page.evaluate(async () => await window.api.resumeTwitterDownload())
  await waitFor(async () => {
    const snapshot = await page.evaluate(
      async () => await window.api.getTwitterDownloadSnapshot()
    )
    if (snapshot.status === 'failed' || snapshot.status === 'cancelled') {
      throw new Error(snapshot.error || `200-range resume ${snapshot.status}`)
    }
    return snapshot.status === 'completed'
  }, 60_000)
  const tweet200Size = (await stat(tweet200Path)).size
  if (tweet200Size !== tweetSourceSize) {
    throw new Error(
      `200-range resume size ${tweet200Size} != source ${tweetSourceSize}`
    )
  }
  if (tweetRangeStarts.length !== rangeStartsBefore) {
    throw new Error('fixture unexpectedly honoured Range during the 200 case')
  }
  tweetIgnoreRange = false

  const exclusiveSession = await page.evaluate(
    async ({ url, pageReferer }) =>
      await window.api.inspect({ url, headers: { referer: pageReferer } }),
    { url: `${baseUrl}/master.m3u8`, pageReferer: referer }
  )

  await page.evaluate(
    async ({ variantUrl, outputPath }) =>
      await window.api.startTwitterDownload({ variantUrl, outputPath }),
    {
      variantUrl: tweetVariantUrl,
      outputPath: join(fixtureDir, 'smoke-tweet-exclusive.mp4')
    }
  )
  await waitFor(async () => {
    const snapshot = await page.evaluate(
      async () => await window.api.getTwitterDownloadSnapshot()
    )
    return snapshot.status === 'downloading' && snapshot.bytesDownloaded > 0
  }, 10_000)
  const hlsBlocked = await page.evaluate(
    async ({ sessionId, outputPath }) => {
      try {
        await window.api.startDownload({
          sessionId,
          outputPath,
          concurrency: 1,
          transcodeMode: 'remux'
        })
        return ''
      } catch (error) {
        return String(error && error.message ? error.message : error)
      }
    },
    {
      sessionId: exclusiveSession.sessionId,
      outputPath: join(fixtureDir, 'smoke-hls-blocked.mp4')
    }
  )
  if (!hlsBlocked.includes('已有下载任务正在进行')) {
    throw new Error(`HLS download was not blocked: ${hlsBlocked}`)
  }
  const hlsRetryBlocked = await page.evaluate(async () => {
    try {
      await window.api.retryDownload()
      return ''
    } catch (error) {
      return String(error && error.message ? error.message : error)
    }
  })
  if (!hlsRetryBlocked.includes('已有下载任务正在进行')) {
    throw new Error(`HLS retry was not blocked: ${hlsRetryBlocked}`)
  }
  await page.evaluate(async () => await window.api.cancelTwitterDownload())
  tweetChunkDelayMs = 0

  // 构造一个 failed 的推文任务，用于验证 HLS 活跃时 retry 也被互斥拦住。
  await page.evaluate(
    async ({ variantUrl, outputPath }) => {
      try {
        await window.api.startTwitterDownload({ variantUrl, outputPath })
      } catch {
        // The failure surfaces through the snapshot.
      }
    },
    {
      variantUrl: tweetVariantUrl,
      outputPath: '/dev/null/smoke-tweet-failed.mp4'
    }
  )
  await waitFor(async () => {
    const snapshot = await page.evaluate(
      async () => await window.api.getTwitterDownloadSnapshot()
    )
    return snapshot.status === 'failed'
  }, 15_000)

  segmentDelayMs = 400
  await page.evaluate(
    async ({ sessionId, outputPath }) =>
      await window.api.startDownload({
        sessionId,
        outputPath,
        concurrency: 1,
        transcodeMode: 'remux'
      }),
    {
      sessionId: exclusiveSession.sessionId,
      outputPath: join(fixtureDir, 'smoke-hls-active.mp4')
    }
  )
  await waitFor(async () => {
    const snapshot = await page.evaluate(
      async () => await window.api.getDownloadSnapshot()
    )
    return snapshot.status === 'downloading'
  }, 10_000)
  const twitterBlocked = await page.evaluate(
    async ({ variantUrl, outputPath }) => {
      try {
        await window.api.startTwitterDownload({ variantUrl, outputPath })
        return ''
      } catch (error) {
        return String(error && error.message ? error.message : error)
      }
    },
    {
      variantUrl: tweetVariantUrl,
      outputPath: join(fixtureDir, 'smoke-tweet-blocked.mp4')
    }
  )
  if (!twitterBlocked.includes('已有下载任务正在进行')) {
    throw new Error(`Twitter download was not blocked: ${twitterBlocked}`)
  }
  const twitterRetryBlocked = await page.evaluate(async () => {
    try {
      await window.api.retryTwitterDownload()
      return ''
    } catch (error) {
      return String(error && error.message ? error.message : error)
    }
  })
  if (!twitterRetryBlocked.includes('已有下载任务正在进行')) {
    throw new Error(`Twitter retry was not blocked: ${twitterRetryBlocked}`)
  }
  await page.evaluate(async () => await window.api.cancelDownload())
  segmentDelayMs = 0

  if (!tweetUserAgent) {
    throw new Error('tweet-result request had an empty User-Agent')
  }


  await page.evaluate(async () => {
    await window.api.updateSettings({
      theme: 'system',
      concurrency: 8,
      outputDir: '',
      listDensity: 'comfortable'
    })
  })

  console.log(
    JSON.stringify(
      {
        ok: true,
        outputPath,
        outputBytes: outputInfo.size,
        duration,
        compatiblePath,
        compatibleBytes: compatibleInfo.size,
        codecs,
        overridePath,
        overrideDuration,
        fmp4Path,
        fmp4Duration,
        tweetPath,
        tweetBytes: tweetInfo.size,
        tweetDuration,
        tweetStreams,
        tweetPausePath,
        tweetPauseDuration,
        tweet2Path,
        tweet2Bytes: tweet2Info.size,
        tweet2Duration,
        tweetSourceBytes: tweetSourceSize,
        tweet2SourceBytes: tweet2SourceSize,
        tweetPauseBytes: tweetPauseSize,
        tweet200Bytes: tweet200Size,
        tweetSmallLayout,
        tweetUserAgentPresent: Boolean(tweetUserAgent),
        tweetRangeStarts,
        settingsThemeDark: true,
        layout,
        smallLayout,
        consoleErrors
      },
      null,
      2
    )
  )
} finally {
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

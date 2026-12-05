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

await writeFile(keyPath, KEY_BYTES)

const server = createServer(async (request, response) => {
  try {
    if (referer && request.headers.referer !== referer) {
      response.writeHead(403).end('missing referer')
      return
    }
    const requestUrl = new URL(request.url || '/', 'http://127.0.0.1')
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
    createReadStream(filePath).pipe(response)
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
    ELECTRON_DISABLE_SECURITY_WARNINGS: '1'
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

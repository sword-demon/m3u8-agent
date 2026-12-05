import { spawnSync } from 'node:child_process'
import { createServer } from 'node:http'
import { mkdir, stat } from 'node:fs/promises'
import { dirname } from 'node:path'
import { _electron as electron } from 'playwright'

const sourceUrl = process.env.LIVE_URL
const outputPath = process.env.LIVE_OUTPUT
const segmentLimit = Number(process.env.LIVE_SEGMENTS || '8')
const concurrency = process.env.LIVE_CONCURRENCY || '2'
const networkMode = process.env.LIVE_NETWORK_MODE || 'direct'
const userAgent =
  process.env.LIVE_UA ||
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
const referer = process.env.LIVE_REFERER ?? ''
const executablePath =
  process.env.E2E_EXECUTABLE ||
  'release/mac-arm64/M3U8 Agent.app/Contents/MacOS/M3U8 Agent'

if (!sourceUrl || !outputPath) {
  throw new Error('LIVE_URL and LIVE_OUTPUT are required')
}

const manifest = spawnSync(
  'curl',
  [
    '-sS',
    '--max-time',
    '30',
    '-A',
    userAgent,
    sourceUrl
  ],
  { encoding: 'utf8' }
)
if (manifest.status !== 0 || !manifest.stdout.includes('#EXTM3U')) {
  throw new Error(`manifest fetch failed: ${manifest.stderr || ''}`)
}

const shortened = buildShortenedManifest(
  manifest.stdout,
  sourceUrl,
  segmentLimit
)
const localRequests = []
const server = createServer((request, response) => {
  localRequests.push(request.url || '')
  response.writeHead(200, {
    'Content-Type': 'application/vnd.apple.mpegurl',
    'Content-Length': String(Buffer.byteLength(shortened))
  })
  response.end(shortened)
})
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
const localUrl = `http://127.0.0.1:${server.address().port}/short.m3u8`

await mkdir(dirname(outputPath), { recursive: true })

const app = await electron.launch({
  executablePath,
  args: [],
  env: {
    ...process.env,
    ELECTRON_DISABLE_SECURITY_WARNINGS: '1'
  }
})
const page = await app.firstWindow()
const consoleErrors = []
page.on('console', (message) => {
  if (message.type() === 'error') {
    consoleErrors.push(message.text())
  }
})
page.on('pageerror', (error) => {
  consoleErrors.push(error.message)
})
await app.evaluate(({ BrowserWindow }) => {
  BrowserWindow.getAllWindows()[0].setSize(1440, 920)
})
await page.waitForTimeout(300)

try {
  await page.waitForSelector('text=M3U8 Agent', { timeout: 15_000 })

  await page.locator('header button[aria-label="设置"]').click()
  const settingsDialog = page.getByRole('dialog')
  await settingsDialog
    .locator('[data-testid="network-mode-select"]')
    .selectOption(networkMode)
  await settingsDialog.getByRole('button', { name: '保存设置' }).click()
  await page.waitForTimeout(300)

  await page.getByRole('button', { name: /请求头/ }).click()
  await page.locator('input[placeholder*="Mozilla"]').fill(userAgent)
  if (referer) {
    await page
      .locator('input[placeholder="https://example.com/"]')
      .fill(referer)
  }
  await page.getByRole('button', { name: '应用请求头' }).click()

  const urlInput = page.locator('input[placeholder*="m3u8"]')
  await urlInput.fill(localUrl)
  console.log(
    JSON.stringify({
      localUrl,
      inputValue: await urlInput.inputValue(),
      parseButtons: await page
        .getByRole('button', { name: '解析链接' })
        .count(),
      parseDisabled: await page
        .getByRole('button', { name: '解析链接' })
        .isDisabled()
    })
  )
  await page.getByRole('button', { name: '解析链接' }).click()
  try {
    await page.waitForSelector('text=总时长', { timeout: 30_000 })
  } catch {
    const body = await page.locator('body').innerText()
    console.error(
      JSON.stringify(
        {
          parseFailed: true,
          networkMode,
          localRequests,
          consoleErrors,
          body: body.slice(-2_000)
        },
        null,
        2
      )
    )
    throw new Error('manifest parse did not complete')
  }
  await page.waitForTimeout(500)

  const summaryText = await page.locator('body').innerText()
  const countMatch = summaryText.match(/视频切片\s+(\d+)/)
  if (Number(countMatch?.[1]) !== segmentLimit) {
    throw new Error(`expected ${segmentLimit} segments, got ${countMatch?.[1]}`)
  }

  await page
    .locator('[data-testid="concurrency-select"]')
    .selectOption(concurrency)

  await app.evaluate(
    ({ dialog }, path) => {
      dialog.showSaveDialog = async () => ({
        canceled: false,
        filePath: path
      })
    },
    outputPath
  )
  await page.getByRole('button', { name: '开始下载' }).click()

  const started = Date.now()
  let finalSnapshot = null
  while (Date.now() - started < 10 * 60 * 1000) {
    const snapshot = await page.evaluate(
      async () => await window.api.getDownloadSnapshot()
    )
    finalSnapshot = snapshot
    console.log(
      JSON.stringify({
        elapsedSeconds: Math.round((Date.now() - started) / 1000),
        status: snapshot.status,
        completedSegments: snapshot.completedSegments,
        totalSegments: snapshot.totalSegments,
        bytesDownloaded: snapshot.bytesDownloaded,
        message: snapshot.message,
        error: snapshot.error
      })
    )
    if (snapshot.status === 'completed') {
      break
    }
    if (snapshot.status === 'failed' || snapshot.status === 'cancelled') {
      throw new Error(snapshot.error || `download ${snapshot.status}`)
    }
    await page.waitForTimeout(5_000)
  }
  if (finalSnapshot?.status !== 'completed') {
    throw new Error('subset download did not complete')
  }

  const info = await stat(outputPath)
  const probe = spawnSync(
    'ffprobe',
    [
      '-v',
      'error',
      '-show_entries',
      'format=duration',
      '-of',
      'default=nw=1:nk=1',
      outputPath
    ],
    { encoding: 'utf8' }
  )
  console.log(
    JSON.stringify(
      {
        ok: true,
        sourceUrl,
        localManifest: localUrl,
        segmentLimit,
        outputPath,
        outputBytes: info.size,
        duration: Number((probe.stdout || '').trim())
      },
      null,
      2
    )
  )
} finally {
  await app.close().catch(() => {})
  await new Promise((resolve) => server.close(resolve))
}

function buildShortenedManifest(input, baseUrl, limit) {
  const lines = input.split(/\r?\n/)
  const output = []
  let keptSegments = 0
  let pendingInf = null

  for (const line of lines) {
    if (line.startsWith('#EXTM3U')) {
      output.push(line)
      continue
    }
    if (line.startsWith('#EXT-X-VERSION:') || line.startsWith('#EXT-X-TARGETDURATION:') || line.startsWith('#EXT-X-MEDIA-SEQUENCE:')) {
      output.push(line)
      continue
    }
    if (line.startsWith('#EXT-X-KEY:')) {
      output.push(rewriteKeyUri(line, baseUrl))
      continue
    }
    if (line.startsWith('#EXT-X-MAP:')) {
      output.push(rewriteUriAttribute(line, baseUrl))
      continue
    }
    if (line.startsWith('#EXTINF:')) {
      pendingInf = line
      continue
    }
    if (line.startsWith('#') || !pendingInf) {
      continue
    }
    output.push(pendingInf)
    output.push(new URL(line, baseUrl).toString())
    pendingInf = null
    keptSegments += 1
    if (keptSegments >= limit) {
      output.push('#EXT-X-ENDLIST')
      break
    }
  }
  return `${output.join('\n')}\n`
}

function rewriteKeyUri(line, baseUrl) {
  return line.replace(/URI="([^"]+)"/i, (_match, uri) => {
    return `URI="${new URL(uri, baseUrl).toString()}"`
  })
}

function rewriteUriAttribute(line, baseUrl) {
  return line.replace(/URI="([^"]+)"/i, (_match, uri) => {
    return `URI="${new URL(uri, baseUrl).toString()}"`
  })
}

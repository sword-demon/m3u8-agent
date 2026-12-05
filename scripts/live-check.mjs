import { spawnSync } from 'node:child_process'
import { mkdir, stat } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { _electron as electron } from 'playwright'

const url = process.env.LIVE_URL
const outputPath = process.env.LIVE_OUTPUT
const userAgent =
  process.env.LIVE_UA ||
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
const concurrency = process.env.LIVE_CONCURRENCY || '4'
const referer = process.env.LIVE_REFERER ?? ''
const networkMode = process.env.LIVE_NETWORK_MODE || 'system'
const executablePath =
  process.env.E2E_EXECUTABLE ||
  'release/mac-arm64/M3U8 Agent.app/Contents/MacOS/M3U8 Agent'

if (!url || !outputPath) {
  throw new Error('LIVE_URL and LIVE_OUTPUT are required')
}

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
  let settingsDialog = page.getByRole('dialog')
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

  await page.locator('input[placeholder*="m3u8"]').fill(url)
  await page.getByRole('button', { name: '解析链接' }).click()
  await page.waitForSelector('text=总时长', { timeout: 30_000 })
  await page.waitForTimeout(800)

  await page.getByRole('tab', { name: /密钥与请求/ }).click()
  await page.waitForSelector('text=Content Key', { timeout: 15_000 })
  const reveal = page.getByRole('button', { name: '显示密钥' }).first()
  if (await reveal.count()) {
    await reveal.click()
  }
  const keyText = await page.evaluate(() => {
    const element = Array.from(document.querySelectorAll('p')).find((item) =>
      /^[0-9a-f]{32}$/i.test(item.textContent?.trim() || '')
    )
    return element?.textContent?.trim() || ''
  })
  const summaryText = await page.locator('body').innerText()
  const segmentMatch = summaryText.match(/视频切片\s+(\d+)/)
  const durationMatch = summaryText.match(/总时长\s+(\d+:\d{2}:\d{2})/)
  console.log(
    JSON.stringify(
      {
        parsed: true,
        keyHex: keyText || null,
        segmentCount: segmentMatch ? Number(segmentMatch[1]) : null,
        duration: durationMatch ? durationMatch[1] : null
      },
      null,
      2
    )
  )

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
  let lastPrinted = 0
  let finalSnapshot = null
  while (Date.now() - started < 90 * 60 * 1000) {
    const snapshot = await page.evaluate(
      async () => await window.api.getDownloadSnapshot()
    )
    finalSnapshot = snapshot
    const elapsed = Date.now() - started
    if (elapsed - lastPrinted > 10_000 || snapshot.status === 'completed') {
      lastPrinted = elapsed
      console.log(
        JSON.stringify({
          elapsedSeconds: Math.round(elapsed / 1000),
          status: snapshot.status,
          completedSegments: snapshot.completedSegments,
          totalSegments: snapshot.totalSegments,
          bytesDownloaded: snapshot.bytesDownloaded,
          speedBytesPerSecond: snapshot.speedBytesPerSecond,
          percent: snapshot.percent,
          message: snapshot.message,
          error: snapshot.error
        })
      )
    }
    if (snapshot.status === 'completed') {
      break
    }
    if (snapshot.status === 'failed' || snapshot.status === 'cancelled') {
      throw new Error(snapshot.error || `download ${snapshot.status}`)
    }
    await page.waitForTimeout(2_000)
  }

  if (finalSnapshot?.status !== 'completed') {
    throw new Error('download did not complete before timeout')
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
  const duration = Number((probe.stdout || '').trim())
  const streams = spawnSync(
    'ffprobe',
    [
      '-v',
      'error',
      '-show_entries',
      'stream=index,codec_name,codec_type,width,height',
      '-of',
      'json',
      outputPath
    ],
    { encoding: 'utf8' }
  )
  console.log(
    JSON.stringify(
      {
        completed: true,
        outputPath,
        outputBytes: info.size,
        duration,
        streams: JSON.parse(streams.stdout || '{}').streams || [],
        consoleErrors
      },
      null,
      2
    )
  )
} finally {
  await app.close().catch(() => {})
}

import { spawnSync } from 'node:child_process'
import { mkdir, rename, rm, stat } from 'node:fs/promises'
import { dirname } from 'node:path'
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
  'release/mac-arm64/StreamQuay.app/Contents/MacOS/StreamQuay'

if (!url || !outputPath) {
  throw new Error('LIVE_URL and LIVE_OUTPUT are required')
}

await mkdir(dirname(outputPath), { recursive: true })
await rm(outputPath, { force: true })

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

let originalSettings = null

async function restoreSettings() {
  if (!originalSettings) {
    return
  }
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

try {
  await page.getByRole('heading', { name: /^(StreamQuay|M3U8 Agent)$/ }).waitFor({ timeout: 15_000 })
  originalSettings = await page.evaluate(() => window.api.getSettings())

  await page.locator('header button[aria-label="设置"]').click()
  const settingsDialog = page.getByRole('dialog')
  await settingsDialog
    .locator('[data-testid="network-mode-select"]')
    .selectOption(networkMode)
  await settingsDialog.locator('select').nth(1).selectOption(concurrency)
  await settingsDialog.getByRole('button', { name: '保存设置' }).click()
  await page.waitForTimeout(300)

  await page.evaluate(
    (directory) => window.api.updateSettings({ outputDir: directory }),
    dirname(outputPath)
  )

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

  const task = await waitForInspection(page)
  if (task.status === 'failed' || task.status === 'cancelled') {
    throw new Error(task.error || task.message || `task ${task.status}`)
  }

  const taskResult = await page.evaluate(
    (taskId) => window.api.getTaskResult(taskId),
    task.taskId
  )
  const inspectResult = taskResult.result
  await page.waitForSelector('text=总时长', { timeout: 30_000 })
  await page.waitForTimeout(500)

  const summaryText = await page.locator('body').innerText()
  const segmentMatch = summaryText.match(/视频切片\s+(\d+)/)
  const durationMatch = summaryText.match(/总时长\s+(\d+:\d{2}(?::\d{2})?)/)
  const keyHexes = inspectResult.keys
    .map((item) => item.keyHex)
    .filter((value) => typeof value === 'string' && value.length > 0)
  console.log(
    JSON.stringify(
      {
        parsed: true,
        taskId: task.taskId,
        keyHex: keyHexes[0] || null,
        keyCount: inspectResult.keys.length,
        encrypted: inspectResult.encrypted,
        container: inspectResult.container,
        segmentCount: segmentMatch ? Number(segmentMatch[1]) : null,
        inspectedSegments: inspectResult.segmentCount,
        duration: durationMatch ? durationMatch[1] : null,
        durationSeconds: inspectResult.duration,
        variant: inspectResult.selectedVariantId,
        title: inspectResult.title
      },
      null,
      2
    )
  )

  const started = Date.now()
  let lastPrinted = 0
  let finalSnapshot = null
  while (Date.now() - started < 90 * 60 * 1000) {
    const tasks = await page.evaluate(() => window.api.listTasks())
    const snapshot = tasks.find((item) => item.taskId === task.taskId)
    if (!snapshot) {
      throw new Error('task disappeared from task list')
    }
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
          totalBytes: snapshot.totalBytes,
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

  const generatedPath = finalSnapshot.outputPath
  if (!generatedPath) {
    throw new Error('completed snapshot has no outputPath')
  }
  if (generatedPath !== outputPath) {
    await rm(outputPath, { force: true })
    await rename(generatedPath, outputPath)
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
  if (!(duration > 0)) {
    throw new Error(`ffprobe returned invalid duration: ${probe.stderr || ''}`)
  }
  console.log(
    JSON.stringify(
      {
        completed: true,
        taskId: task.taskId,
        generatedPath,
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
  await restoreSettings()
  await app.close().catch(() => {})
}

async function waitForInspection(page, timeoutMs = 90_000) {
  const started = Date.now()
  let lastError = null
  while (Date.now() - started < timeoutMs) {
    const tasks = await page.evaluate(() => window.api.listTasks())
    const task = tasks.find((item) => item.sourceUrl === url)
    if (task) {
      if (task.status === 'failed' || task.status === 'cancelled') {
        return task
      }
      if (task.hasResult) {
        return task
      }
      lastError = task.error || task.message
    }
    await page.waitForTimeout(500)
  }
  throw new Error(`task did not start preparing: ${lastError || 'timeout'}`)
}

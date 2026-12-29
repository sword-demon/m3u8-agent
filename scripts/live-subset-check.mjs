import { spawnSync } from 'node:child_process'
import { createServer } from 'node:http'
import { mkdir, rename, rm, stat } from 'node:fs/promises'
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
  'release/mac-arm64/StreamQuay.app/Contents/MacOS/StreamQuay'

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
  let task
  try {
    task = await waitForInspection(page)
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
  const countMatch = summaryText.match(/视频切片\s+(\d+)/)
  if (Number(countMatch?.[1]) !== segmentLimit) {
    throw new Error(`expected ${segmentLimit} segments, got ${countMatch?.[1]}`)
  }
  if (inspectResult.segmentCount !== segmentLimit) {
    throw new Error(
      `inspected segmentCount ${inspectResult.segmentCount} !== ${segmentLimit}`
    )
  }

  const started = Date.now()
  let finalSnapshot = null
  while (Date.now() - started < 10 * 60 * 1000) {
    const tasks = await page.evaluate(() => window.api.listTasks())
    const snapshot = tasks.find((item) => item.taskId === task.taskId)
    if (!snapshot) {
      throw new Error('task disappeared from task list')
    }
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
  if (!(duration > 0)) {
    throw new Error(`ffprobe returned invalid duration: ${probe.stderr || ''}`)
  }
  console.log(
    JSON.stringify(
      {
        ok: true,
        taskId: task.taskId,
        sourceUrl,
        localManifest: localUrl,
        segmentLimit,
        generatedPath,
        outputPath,
        outputBytes: info.size,
        duration,
        encrypted: inspectResult.encrypted,
        container: inspectResult.container,
        consoleErrors
      },
      null,
      2
    )
  )
} finally {
  await restoreSettings()
  await app.close().catch(() => {})
  await new Promise((resolve) => server.close(resolve))
}

async function waitForInspection(page, timeoutMs = 90_000) {
  const started = Date.now()
  let lastMessage = null
  while (Date.now() - started < timeoutMs) {
    const tasks = await page.evaluate(() => window.api.listTasks())
    const task = tasks.find((item) => item.sourceUrl === localUrl)
    if (task) {
      if (task.status === 'failed' || task.status === 'cancelled') {
        return task
      }
      if (task.hasResult) {
        return task
      }
      lastMessage = task.error || task.message
    }
    await page.waitForTimeout(500)
  }
  throw new Error(`task did not start preparing: ${lastMessage || 'timeout'}`)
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

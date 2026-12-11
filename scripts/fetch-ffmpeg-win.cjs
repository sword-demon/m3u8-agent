#!/usr/bin/env node
'use strict'

/**
 * 下载并解压 Windows x64 版 LGPL ffmpeg（@seydx/node-av-ffmpeg-lgpl-win32-x64@7.1.0）。
 * 产物放在 resources/ffmpeg-win32-x64/，不入库（ffmpeg.exe 约 104MB，超过 GitHub 单文件上限）。
 *
 * 只需要 Node 22 与系统自带的 tar（Windows 10 1803+ 内置 bsdtar）。
 */

const { createHash } = require('node:crypto')
const { execFileSync } = require('node:child_process')
const {
  createReadStream,
  createWriteStream,
  existsSync,
  mkdtempSync,
  mkdirSync,
  rmSync,
  statSync
} = require('node:fs')
const { cp, mkdir, stat } = require('node:fs/promises')
const { get } = require('node:https')
const { tmpdir } = require('node:os')
const { join, resolve } = require('node:path')
const { pipeline } = require('node:stream/promises')

const TARBALL_URL =
  'https://registry.npmjs.org/@seydx/node-av-ffmpeg-lgpl-win32-x64/-/node-av-ffmpeg-lgpl-win32-x64-7.1.0.tgz'
const EXPECTED_SHA256 =
  'f0230c54d3490763d9eadb4b4adcebd445f16b9d1fbae738197d007f54cd44ed'
const EXPECTED_BINARY_SHA256 =
  '200a7232e1d5fc83ce1fb306fde2afb873fe12c490d0281c86cec1a9c0704459'

const rootDir = resolve(__dirname, '..')
const targetDir = join(rootDir, 'resources', 'ffmpeg-win32-x64')
const targetBinary = join(targetDir, 'ffmpeg.exe')

async function main() {
  if (existsSync(targetBinary) && statSync(targetBinary).size > 0) {
    const existingHash = await sha256File(targetBinary)
    if (existingHash === EXPECTED_BINARY_SHA256) {
      console.log(
        `[ffmpeg-win] 已存在且校验通过，跳过下载：${targetBinary}（${formatBytes(
          statSync(targetBinary).size
        )}）`
      )
      return
    }
    console.warn(
      '[ffmpeg-win] 已存在的 ffmpeg.exe 校验失败（可能上次中断），重新下载'
    )
    rmSync(targetBinary, { force: true })
  }

  const workDir = mkdtempSync(join(tmpdir(), 'ffmpeg-win32-x64-'))
  const tarballPath = join(workDir, 'ffmpeg-win32-x64.tgz')

  try {
    console.log(`[ffmpeg-win] 下载 ${TARBALL_URL}`)
    await download(TARBALL_URL, tarballPath)
    const tarballSize = statSync(tarballPath).size
    console.log(`[ffmpeg-win] 下载完成：${formatBytes(tarballSize)}`)

    const actual = await sha256File(tarballPath)
    if (actual !== EXPECTED_SHA256) {
      throw new Error(
        `sha256 校验失败：期望 ${EXPECTED_SHA256}，实际 ${actual}`
      )
    }
    console.log('[ffmpeg-win] sha256 校验通过')

    const extractedDir = join(workDir, 'extracted')
    mkdirSync(extractedDir, { recursive: true })
    try {
      execFileSync('tar', ['-xzf', tarballPath, '-C', extractedDir], {
        stdio: 'inherit'
      })
    } catch (error) {
      throw new Error(
        `解压失败（需要系统 tar 命令；Windows 10 1803+ 自带）：${
          error instanceof Error ? error.message : String(error)
        }`
      )
    }

    const packageDir = join(extractedDir, 'package')
    const sourceBinary = join(packageDir, 'ffmpeg.exe')
    const sourceLicense = join(packageDir, 'LICENSE.md')
    const sourceLicenses = join(packageDir, 'licenses')

    if (!existsSync(sourceBinary)) {
      throw new Error(
        `压缩包内没有 package/ffmpeg.exe；实际内容：${listDir(packageDir)}`
      )
    }
    const sourceHash = await sha256File(sourceBinary)
    if (sourceHash !== EXPECTED_BINARY_SHA256) {
      throw new Error(
        `解压出的 ffmpeg.exe 校验失败：期望 ${EXPECTED_BINARY_SHA256}，实际 ${sourceHash}`
      )
    }
    if (!existsSync(sourceLicense) || !existsSync(sourceLicenses)) {
      throw new Error(
        `压缩包内缺少 LICENSE.md 或 licenses/；实际内容：${listDir(packageDir)}`
      )
    }

    await mkdir(targetDir, { recursive: true })
    await cp(sourceBinary, targetBinary)
    await cp(sourceLicense, join(targetDir, 'LICENSE.md'), { recursive: true })
    await cp(sourceLicenses, join(targetDir, 'licenses'), {
      recursive: true
    })

    const size = (await stat(targetBinary)).size
    if (size <= 0) {
      throw new Error('解压后的 ffmpeg.exe 为空')
    }
    const targetHash = await sha256File(targetBinary)
    if (targetHash !== EXPECTED_BINARY_SHA256) {
      rmSync(targetBinary, { force: true })
      throw new Error(
        `写入后的 ffmpeg.exe 校验失败：期望 ${EXPECTED_BINARY_SHA256}，实际 ${targetHash}`
      )
    }
    console.log(
      `[ffmpeg-win] 完成：${targetBinary}（${formatBytes(size)}）+ LICENSE.md + licenses/`
    )
  } finally {
    rmSync(workDir, { recursive: true, force: true })
  }
}

function download(url, destination, redirects = 0) {
  return new Promise((resolvePromise, reject) => {
    if (redirects > 5) {
      reject(new Error(`下载重定向次数过多：${url}`))
      return
    }
    const request = get(
      url,
      {
        headers: {
          'User-Agent': 'm3u8-agent-build',
          Accept: 'application/octet-stream'
        }
      },
      (response) => {
        const status = response.statusCode || 0
        if (status >= 300 && status < 400 && response.headers.location) {
          response.resume()
          const next = new URL(response.headers.location, url).toString()
          download(next, destination, redirects + 1).then(
            resolvePromise,
            reject
          )
          return
        }
        if (status !== 200) {
          response.resume()
          reject(new Error(`下载失败：HTTP ${status} ${url}`))
          return
        }
        pipeline(response, createWriteStream(destination)).then(
          resolvePromise,
          reject
        )
        const total = Number(response.headers['content-length'] || 0)
        let received = 0
        let lastLogged = 0
        response.on('data', (chunk) => {
          received += chunk.length
          if (total > 0 && received - lastLogged >= 10 * 1024 * 1024) {
            lastLogged = received
            console.log(
              `[ffmpeg-win] 下载进度 ${Math.floor((received / total) * 100)}%（${formatBytes(received)} / ${formatBytes(total)}）`
            )
          }
        })
      }
    )
    request.on('error', (error) => {
      reject(new Error(`下载失败：${error.message}`))
    })
    request.setTimeout(600_000, () => {
      request.destroy(new Error('下载超时（600 秒）'))
    })
  })
}

function sha256File(path) {
  return new Promise((resolvePromise, reject) => {
    const hash = createHash('sha256')
    createReadStream(path)
      .on('error', reject)
      .on('data', (chunk) => hash.update(chunk))
      .on('end', () => resolvePromise(hash.digest('hex')))
  })
}

function listDir(dir) {
  try {
    return require('node:fs')
      .readdirSync(dir)
      .join(', ')
  } catch {
    return '<目录不存在>'
  }
}

function formatBytes(bytes) {
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

main().catch((error) => {
  console.error(
    `\n[ffmpeg-win] 失败：${error instanceof Error ? error.message : error}\n` +
      '提示：需要联网访问 registry.npmjs.org，并确保系统 tar 可用；' +
      `可手动清理 ${targetDir} 后重试。`
  )
  process.exitCode = 1
})

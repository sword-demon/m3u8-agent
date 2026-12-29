import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { createReadStream, createWriteStream } from 'node:fs'
import { join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { app } from 'electron'
import type { FfmpegStatus, TranscodeMode } from '@shared/types'

export class FfmpegError extends Error {
  readonly details: string

  constructor(message: string, details = '') {
    super(message)
    this.name = 'FfmpegError'
    this.details = details
  }
}

function ffmpegBinaryName(): string {
  return process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg'
}

/**
 * 打包后：Windows 与 macOS 都在 resources/ffmpeg/ 下（Windows 为 ffmpeg.exe）。
 * 开发态：Windows 优先用 fetch-ffmpeg-win.cjs 下载的 resources/ffmpeg-win32-x64/ffmpeg.exe，
 * 再回退到 resources/ffmpeg/ffmpeg.exe；其他平台保持 resources/ffmpeg/ffmpeg。
 */
export function resolveFfmpegPath(): string {
  const binary = ffmpegBinaryName()
  const candidates: string[] = []

  if (app.isPackaged) {
    candidates.push(join(process.resourcesPath, 'ffmpeg', binary))
  } else {
    const appPath = app.getAppPath()
    if (process.platform === 'win32') {
      candidates.push(join(appPath, 'resources', 'ffmpeg-win32-x64', binary))
    }
    candidates.push(join(appPath, 'resources', 'ffmpeg', binary))
  }

  for (const candidate of candidates) {
    if (existsSync(candidate)) {
      return candidate
    }
  }
  return 'ffmpeg'
}

export async function getFfmpegStatus(): Promise<FfmpegStatus> {
  const path = resolveFfmpegPath()
  try {
    const version = await runCapture(path, ['-version'])
    const firstLine = version.split(/\r?\n/)[0] || ''
    return {
      available: true,
      path,
      version: firstLine.replace(/^ffmpeg version\s*/i, '')
    }
  } catch (error) {
    return {
      available: false,
      path,
      error: error instanceof Error ? error.message : 'ffmpeg 不可用'
    }
  }
}

export async function concatFiles(
  files: string[],
  outputPath: string
): Promise<void> {
  if (files.length === 0) {
    throw new Error('没有可合并的切片')
  }
  for (let index = 0; index < files.length; index += 1) {
    await pipeline(
      createReadStream(files[index]),
      createWriteStream(outputPath, {
        flags: index === 0 ? 'w' : 'a'
      })
    )
  }
}

export async function verifyMp4Video(path: string, signal: AbortSignal): Promise<void> {
  await runFfmpeg([
    '-hide_banner', '-loglevel', 'error', '-nostdin', '-xerror',
    '-abort_on', 'empty_output', '-protocol_whitelist', 'file',
    '-f', 'mov', '-i', path, '-map', '0:V:0', '-frames:v', '1', '-f', 'null', '-'
  ], 0, signal)
}

export interface RunFfmpegOptions {
  videoPath: string
  audioPath?: string
  outputPath: string
  mode: TranscodeMode
  duration: number
  signal: AbortSignal
  onProgress?: (fraction: number) => void
}

export async function remuxOrTranscode(
  options: RunFfmpegOptions
): Promise<void> {
  const args = [
    '-hide_banner',
    '-y',
    '-loglevel',
    'error',
    '-progress',
    'pipe:1',
    '-nostats',
    '-i',
    options.videoPath
  ]

  if (options.audioPath) {
    args.push('-i', options.audioPath)
    args.push('-map', '0:v:0?', '-map', '1:a:0?')
  } else {
    args.push('-map', '0:v:0?', '-map', '0:a:0?')
  }

  if (options.mode === 'compatible') {
    // macOS 用 VideoToolbox；Windows 的 LGPL ffmpeg 7.1.0 带 Media Foundation 的
    // h264_mf 编码器。其他平台没有内置编码器，直接给出清晰错误。
    args.push(
      '-c:v',
      compatibleVideoEncoder(),
      '-b:v',
      '4M',
      '-pix_fmt',
      'yuv420p',
      '-c:a',
      'aac',
      '-b:a',
      '192k',
      '-ac',
      '2'
    )
  } else {
    args.push('-c', 'copy')
  }

  args.push('-movflags', '+faststart', '-f', 'mp4', options.outputPath)
  await runFfmpeg(args, options.duration, options.signal, options.onProgress)
}

function compatibleVideoEncoder(): string {
  switch (process.platform) {
    case 'darwin':
      return 'h264_videotoolbox'
    case 'win32':
      return 'h264_mf'
    default:
      throw new FfmpegError(
        `当前平台（${process.platform}）没有配置兼容转码编码器；可改用快速封装`
      )
  }
}

function runFfmpeg(
  args: string[],
  duration: number,
  signal: AbortSignal,
  onProgress?: (fraction: number) => void
): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(createAbortError())
      return
    }

    const child = spawn(resolveFfmpegPath(), args, {
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true
    })
    let stderr = ''
    let stdoutBuffer = ''
    let settled = false

    const abort = (): void => {
      if (child.exitCode === null && child.signalCode === null) {
        child.kill('SIGTERM')
        setTimeout(() => {
          if (child.exitCode === null && child.signalCode === null) {
            child.kill('SIGKILL')
          }
        }, 1_500).unref()
      }
    }
    signal.addEventListener('abort', abort, { once: true })

    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (chunk: string) => {
      stdoutBuffer += chunk
      const lines = stdoutBuffer.split(/\r?\n/)
      stdoutBuffer = lines.pop() || ''
      for (const line of lines) {
        const [rawKey, rawValue] = line.split('=')
        if (!rawKey || rawValue === undefined) {
          continue
        }
        if (rawKey === 'out_time_us' || rawKey === 'out_time_ms') {
          const microseconds = Number(rawValue)
          if (duration > 0 && Number.isFinite(microseconds)) {
            onProgress?.(
              Math.min(1, Math.max(0, microseconds / 1_000_000 / duration))
            )
          }
        }
      }
    })

    child.stderr.setEncoding('utf8')
    child.stderr.on('data', (chunk: string) => {
      stderr = `${stderr}${chunk}`.slice(-12_000)
    })

    child.once('error', (error) => {
      if (settled) {
        return
      }
      settled = true
      signal.removeEventListener('abort', abort)
      reject(
        new FfmpegError(
          error.message.includes('ENOENT')
            ? '找不到 ffmpeg；请检查应用资源或系统 PATH'
            : error.message,
          stderr
        )
      )
    })

    child.once('close', (code) => {
      if (settled) {
        return
      }
      settled = true
      signal.removeEventListener('abort', abort)
      if (signal.aborted) {
        reject(createAbortError())
        return
      }
      if (code === 0) {
        onProgress?.(1)
        resolve()
        return
      }
      const message = stderr.trim().split(/\r?\n/).slice(-4).join('\n')
      reject(
        new FfmpegError(
          message ||
            `ffmpeg 退出码 ${code ?? 'unknown'}`,
          stderr
        )
      )
    })
  })
}

function runCapture(command: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true
    })
    let stdout = ''
    let stderr = ''
    const timeout = setTimeout(() => {
      child.kill('SIGTERM')
      reject(new Error('ffmpeg 启动超时'))
    }, 5_000)

    child.stdout.setEncoding('utf8')
    child.stderr.setEncoding('utf8')
    child.stdout.on('data', (chunk: string) => {
      stdout += chunk
    })
    child.stderr.on('data', (chunk: string) => {
      stderr += chunk
    })
    child.once('error', (error) => {
      clearTimeout(timeout)
      reject(error)
    })
    child.once('close', (code) => {
      clearTimeout(timeout)
      if (code === 0) {
        resolve(stdout)
      } else {
        reject(new Error(stderr || `ffmpeg 退出码 ${code}`))
      }
    })
  })
}

function createAbortError(): Error {
  const error = new Error('操作已取消')
  error.name = 'AbortError'
  return error
}

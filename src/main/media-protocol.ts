import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { Readable } from 'node:stream'
import { protocol } from 'electron'

const mediaPaths = new Map<string, string>()

export function registerMediaScheme(): void {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: 'm3u8-media',
      privileges: {
        standard: true,
        secure: true,
        supportFetchAPI: true,
        stream: true,
        bypassCSP: true
      }
    }
  ])
}

export function registerMediaProtocol(): void {
  protocol.handle('m3u8-media', async (request) => {
    const url = new URL(request.url)
    const token = url.pathname.replace(/^\//, '')
    const filePath = mediaPaths.get(token)
    if (!filePath) {
      return new Response('Not found', { status: 404 })
    }

    let info
    try {
      info = await stat(filePath)
    } catch {
      return new Response('Not found', { status: 404 })
    }
    if (!info.isFile()) {
      return new Response('Not found', { status: 404 })
    }

    const range = parseRange(request.headers.get('range'), info.size)
    if (range === 'invalid') {
      return new Response('Range not satisfiable', {
        status: 416,
        headers: {
          'Content-Range': `bytes */${info.size}`
        }
      })
    }

    const start = range ? range.start : 0
    const end = range ? range.end : Math.max(0, info.size - 1)
    const length = Math.max(0, end - start + 1)
    const stream = createReadStream(filePath, { start, end })
    const headers: Record<string, string> = {
      'Content-Type': 'video/mp4',
      'Content-Length': String(length),
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'no-store'
    }
    if (range) {
      headers['Content-Range'] = `bytes ${start}-${end}/${info.size}`
    }

    return new Response(
      Readable.toWeb(stream) as unknown as ReadableStream,
      {
        status: range ? 206 : 200,
        headers
      }
    )
  })
}

export function createLocalMediaUrl(filePath: string): string {
  const token = randomUUID()
  mediaPaths.set(token, filePath)
  return `m3u8-media://local/${token}`
}

function parseRange(
  value: string | null,
  size: number
):
  | { start: number; end: number }
  | null
  | 'invalid' {
  if (!value) {
    return null
  }
  const match = /^bytes=(\d*)-(\d*)$/i.exec(value.trim())
  if (!match) {
    return 'invalid'
  }
  const [, startText, endText] = match
  if (!startText && !endText) {
    return 'invalid'
  }

  if (!startText) {
    const suffixLength = Number(endText)
    if (!Number.isFinite(suffixLength) || suffixLength <= 0) {
      return 'invalid'
    }
    return {
      start: Math.max(0, size - suffixLength),
      end: size - 1
    }
  }

  const start = Number(startText)
  const end = endText ? Number(endText) : size - 1
  if (
    !Number.isFinite(start) ||
    !Number.isFinite(end) ||
    start < 0 ||
    end < start ||
    start >= size
  ) {
    return 'invalid'
  }
  return {
    start,
    end: Math.min(size - 1, end)
  }
}

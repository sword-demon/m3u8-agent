import { net, session } from 'electron'
import type {
  FetchResourceResponse,
  HeaderInput,
  NetworkMode,
  ResourceRange
} from '@shared/types'

export class HttpError extends Error {
  readonly status: number
  readonly url: string
  readonly transient: boolean

  constructor(status: number, url: string, message?: string) {
    super(message || `HTTP ${status} for ${url}`)
    this.name = 'HttpError'
    this.status = status
    this.url = url
    this.transient =
      status === 408 ||
      status === 425 ||
      status === 429 ||
      status >= 500
  }
}

let directSessionPromise: Promise<Electron.Session> | null = null

function getDirectSession(): Promise<Electron.Session> {
  if (!directSessionPromise) {
    directSessionPromise = (async () => {
      const directSession = session.fromPartition('m3u8-agent-direct', {
        cache: false
      })
      await directSession.setProxy({ mode: 'direct' })
      return directSession
    })()
  }
  return directSessionPromise
}

export function describeHttpError(error: HttpError): string {
  switch (error.status) {
    case 401:
      return 'HTTP 401：服务端要求认证；请填写有效的 Cookie 或 Authorization 后重试'
    case 403:
      return 'HTTP 403：服务端拒绝访问；请检查 Referer、Cookie 和授权信息'
    case 404:
      return 'HTTP 404：资源不存在；链接可能已失效或地址不完整'
    case 410:
      return 'HTTP 410：链接已过期或资源已被删除；请重新获取新的 m3u8 地址'
    case 429:
      return 'HTTP 429：请求过于频繁；请稍后重试'
    default:
      return error.status >= 500
        ? `HTTP ${error.status}：服务端暂时不可用；请稍后重试`
        : `HTTP ${error.status}：服务端拒绝了请求`
  }
}

export function buildHeaders(
  input: HeaderInput | undefined,
  range?: ResourceRange,
  accept = '*/*'
): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: accept
  }
  if (input?.userAgent) {
    headers['User-Agent'] = input.userAgent
  }
  if (input?.referer) {
    headers.Referer = input.referer
  }
  if (input?.cookie) {
    headers.Cookie = input.cookie
  }
  if (input?.authorization) {
    headers.Authorization = input.authorization
  }
  if (range) {
    headers.Range = `bytes=${range.start}-${range.end}`
  }
  return headers
}

export async function fetchResource(
  url: string,
  headers: HeaderInput | undefined,
  range?: ResourceRange,
  timeoutMs = 30_000,
  signal?: AbortSignal,
  networkMode: NetworkMode = 'system',
  accept?: string
): Promise<FetchResourceResponse> {
  const timeoutSignal = AbortSignal.timeout(timeoutMs)
  const combinedSignal = signal
    ? AbortSignal.any([signal, timeoutSignal])
    : timeoutSignal
  try {
    const init = {
      method: 'GET',
      headers: buildHeaders(headers, range, accept),
      redirect: 'follow' as const,
      signal: combinedSignal
    }
    const response =
      networkMode === 'direct'
        ? await (await getDirectSession()).fetch(url, init)
        : await net.fetch(url, init)

    const responseHeaders: Record<string, string> = {}
    response.headers.forEach((value, key) => {
      responseHeaders[key.toLowerCase()] = value
    })

    const buffer = await response.arrayBuffer()
    const data = new Uint8Array(buffer)

    if (!response.ok) {
      const error = new HttpError(
        response.status,
        url,
        `HTTP ${response.status} ${response.statusText || ''}`.trim()
      )
      error.message = describeHttpError(error)
      throw error
    }

    return {
      url,
      finalUrl: response.url || url,
      status: response.status,
      statusText: response.statusText,
      headers: responseHeaders,
      data
    }
  } catch (error) {
    if (timeoutSignal.aborted && !signal?.aborted) {
      const timeoutError = new Error(
        `请求超时（${Math.max(1, Math.round(timeoutMs / 1000))} 秒）`
      )
      timeoutError.name = 'TimeoutError'
      throw timeoutError
    }
    throw error
  }
}

/**
 * 流式请求：调用方直接读取 `response.body`，用于单文件直链下载。
 * 签名地址不进 HTTP 缓存，Cookie 只通过调用方显式设置的请求头发送。
 */
export async function fetchStream(
  url: string,
  init: RequestInit,
  networkMode: NetworkMode = 'system'
): Promise<Response> {
  const request: RequestInit = { ...init, cache: 'no-store', credentials: 'omit' }
  if (networkMode === 'direct') {
    return (await getDirectSession()).fetch(url, request)
  }
  return net.fetch(url, request)
}

export async function fetchText(
  url: string,
  headers: HeaderInput | undefined,
  timeoutMs = 30_000,
  signal?: AbortSignal,
  networkMode: NetworkMode = 'system'
): Promise<{ text: string; finalUrl: string; response: FetchResourceResponse }> {
  const response = await fetchResource(
    url,
    headers,
    undefined,
    timeoutMs,
    signal,
    networkMode
  )
  const text = new TextDecoder('utf-8').decode(response.data)
  return {
    text: text.replace(/^\uFEFF/, ''),
    finalUrl: response.finalUrl,
    response
  }
}

export async function fetchKeyBytes(
  url: string,
  headers: HeaderInput | undefined,
  networkMode: NetworkMode = 'system'
): Promise<Buffer> {
  const response = await fetchResource(
    url,
    headers,
    undefined,
    30_000,
    undefined,
    networkMode
  )
  if (response.data.byteLength !== 16) {
    throw new Error(
      `密钥长度应为 16 字节，实际为 ${response.data.byteLength} 字节`
    )
  }
  return Buffer.from(response.data)
}

export function isTransientError(error: unknown): boolean {
  if (error instanceof HttpError) {
    return error.transient
  }
  return true
}

export function sleep(milliseconds: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, milliseconds)
  })
}

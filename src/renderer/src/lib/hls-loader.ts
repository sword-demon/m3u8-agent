import { LoadStats } from 'hls.js'
import type {
  HlsConfig,
  Loader,
  LoaderCallbacks,
  LoaderConfiguration,
  LoaderContext
} from 'hls.js'

export function createElectronHlsLoader(
  sessionId: string
): new (config: HlsConfig) => Loader<LoaderContext> {
  return class ElectronHlsLoader implements Loader<LoaderContext> {
    context: LoaderContext | null = null
    stats = new LoadStats()
    private aborted = false

    constructor(_config: HlsConfig) {}

    destroy(): void {
      this.abort()
    }

    abort(): void {
      this.aborted = true
      this.stats.aborted = true
    }

    load(
      context: LoaderContext,
      _config: LoaderConfiguration,
      callbacks: LoaderCallbacks<LoaderContext>
    ): void {
      this.context = context
      this.aborted = false
      this.stats.loading.start = performance.now()
      this.stats.loading.first = 0
      this.stats.loading.end = 0
      this.stats.loaded = 0
      this.stats.total = 0

      void this.fetch(context)
        .then(({ data, finalUrl, status }) => {
          if (this.aborted) {
            callbacks.onAbort?.(this.stats, context, null)
            return
          }
          this.stats.loaded = data.byteLength
          this.stats.total = data.byteLength
          this.stats.loading.first = performance.now()
          this.stats.loading.end = performance.now()
          callbacks.onSuccess(
            {
              url: finalUrl,
              data:
                context.responseType === 'text'
                  ? new TextDecoder('utf-8').decode(data)
                  : toArrayBuffer(data),
              code: status
            },
            this.stats,
            context,
            null
          )
        })
        .catch((error: unknown) => {
          if (this.aborted) {
            callbacks.onAbort?.(this.stats, context, null)
            return
          }
          this.stats.loading.end = performance.now()
          callbacks.onError(
            {
              code: 0,
              text:
                error instanceof Error
                  ? error.message
                  : '加载 HLS 资源失败'
            },
            context,
            null,
            this.stats
          )
        })
    }

    private async fetch(context: LoaderContext): Promise<{
      data: Uint8Array
      finalUrl: string
      status: number
    }> {
      const response = await window.api.hlsFetch({
        sessionId,
        url: context.url,
        resourceType: context.type,
        range:
          context.rangeStart !== undefined &&
          context.rangeEnd !== undefined
            ? {
                start: context.rangeStart,
                end: context.rangeEnd
              }
            : undefined
      })
      return {
        data: response.data,
        finalUrl: response.finalUrl,
        status: response.status
      }
    }
  }
}

function toArrayBuffer(data: Uint8Array): ArrayBuffer {
  return data.buffer.slice(
    data.byteOffset,
    data.byteOffset + data.byteLength
  ) as ArrayBuffer
}

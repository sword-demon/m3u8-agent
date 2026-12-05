<script setup lang="ts">
import Hls from 'hls.js'
import {
  AlertTriangle,
  KeyRound,
  Loader2,
  MonitorPlay,
  Play,
  RefreshCw,
  ShieldCheck,
  Waves
} from 'lucide-vue-next'
import {
  computed,
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
  shallowRef,
  watch
} from 'vue'
import type { InspectResult } from '@shared/types'
import {
  codecLabel,
  containerLabel,
  formatBitrate,
  formatResolution,
  shortUrl
} from '@/lib/format'
import { createElectronHlsLoader } from '@/lib/hls-loader'
import Badge from './ui/Badge.vue'
import Button from './ui/Button.vue'

const props = defineProps<{
  result: InspectResult
  localMediaUrl?: string
  reloadKey?: number
}>()

const video = ref<HTMLVideoElement | null>(null)
const hls = shallowRef<Hls | null>(null)
const error = ref('')
const loading = ref(false)
const isPlaying = ref(false)
const localMode = computed(() => Boolean(props.localMediaUrl))

const selectedVariant = computed(() =>
  props.result.variants.find(
    (variant) => variant.id === props.result.selectedVariantId
  )
)

const selectedAudio = computed(() =>
  props.result.audioRenditions.find(
    (audio) => audio.id === props.result.selectedAudioId
  )
)

onMounted(() => {
  load()
})

watch(
  () => [props.result.sessionId, props.localMediaUrl, props.reloadKey],
  async () => {
    await nextTick()
    load()
  }
)

onBeforeUnmount(() => {
  destroyHls()
})

function load(): void {
  const media = video.value
  if (!media) {
    return
  }
  destroyHls()
  error.value = ''
  isPlaying.value = false
  media.pause()
  media.removeAttribute('src')
  media.load()

  if (props.localMediaUrl) {
    media.src = props.localMediaUrl
    media.load()
    return
  }

  if (!Hls.isSupported()) {
    error.value = '当前 Chromium 不支持 Media Source Extensions，无法预览 HLS'
    return
  }

  loading.value = true
  const instance = new Hls({
    enableWorker: false,
    lowLatencyMode: false,
    backBufferLength: 60,
    maxBufferLength: 30,
    loader: createElectronHlsLoader(props.result.sessionId)
  })
  hls.value = instance

  instance.on(Hls.Events.MANIFEST_PARSED, () => {
    const levelIndex = selectedVariant.value?.levelIndex
    if (levelIndex !== undefined && levelIndex < instance.levels.length) {
      instance.startLevel = levelIndex
    }
    loading.value = false
  })

  instance.on(Hls.Events.ERROR, (_event, data) => {
    if (!data.fatal) {
      return
    }
    loading.value = false
    error.value = hlsErrorMessage(data.details, data.reason)
    if (data.type === Hls.ErrorTypes.NETWORK_ERROR) {
      // Let hls.js attempt its own recovery before the user reloads manually.
      instance.startLoad()
    }
  })

  instance.attachMedia(media)
  instance.loadSource(props.result.finalUrl)
}

function destroyHls(): void {
  if (hls.value) {
    hls.value.destroy()
    hls.value = null
  }
  loading.value = false
}

async function play(): Promise<void> {
  try {
    await video.value?.play()
  } catch {
    error.value = '播放被浏览器阻止，请再次点击播放'
  }
}

function reload(): void {
  load()
}

function hlsErrorMessage(details: string, reason?: string): string {
  const messages: Record<string, string> = {
    manifestLoadError: '清单加载失败，请检查 URL、请求头或跨域限制',
    manifestParsingError: '清单解析失败，可能包含暂不支持的 HLS 特性',
    levelLoadError: 'Variant 清单加载失败',
    fragLoadError: '切片加载失败，可能是地址失效或请求头不足',
    keyLoadError: '密钥加载失败，请检查 Key URI 或使用手动覆盖',
    bufferAppendError: '媒体解码失败，可能不是受支持的 HLS 编码'
  }
  return (
    messages[details] ||
    reason ||
    'HLS 预览失败，请检查链接和请求上下文'
  )
}
</script>

<template>
  <div class="grid gap-3 xl:grid-cols-[minmax(0,1.65fr)_minmax(280px,0.75fr)]">
    <div
      class="overflow-hidden rounded-2xl border border-border/80 bg-card/80 shadow-sm"
    >
      <div class="flex items-center justify-between border-b border-border/70 px-4 py-2.5">
        <div class="flex items-center gap-2">
          <div
            class="flex h-7 w-7 items-center justify-center rounded-lg bg-primary/10 text-primary"
          >
            <MonitorPlay class="h-3.5 w-3.5" />
          </div>
          <div>
            <p class="text-xs font-semibold">
              {{ localMode ? '本地 MP4 预览' : '远端 HLS 预览' }}
            </p>
            <p class="text-[10px] text-muted-foreground">
              {{ localMode ? '来自本次导出文件' : 'hls.js + 主进程网络桥' }}
            </p>
          </div>
        </div>
        <div class="flex items-center gap-1.5">
          <Badge v-if="result.encrypted" variant="success">
            <ShieldCheck class="h-3 w-3" />
            AES-128
          </Badge>
          <Badge variant="outline">{{ containerLabel(result.container) }}</Badge>
          <Button
            variant="ghost"
            size="icon"
            class="h-8 w-8"
            aria-label="重新加载预览"
            @click="reload"
          >
            <RefreshCw class="h-3.5 w-3.5" />
          </Button>
        </div>
      </div>

      <div class="relative aspect-video bg-[#05080b]">
        <video
          ref="video"
          class="h-full w-full object-contain"
          controls
          playsinline
          preload="metadata"
          @play="isPlaying = true"
          @pause="isPlaying = false"
          @ended="isPlaying = false"
        />

        <div
          v-if="!isPlaying && !error"
          class="pointer-events-none absolute inset-0 flex items-center justify-center bg-gradient-to-t from-black/45 via-transparent to-black/10"
        >
          <button
            class="pointer-events-auto flex h-16 w-16 items-center justify-center rounded-full border border-white/20 bg-black/45 text-white shadow-2xl backdrop-blur transition hover:scale-105 hover:bg-primary hover:text-primary-foreground"
            aria-label="播放"
            @click="play"
          >
            <Play class="ml-1 h-7 w-7 fill-current" />
          </button>
        </div>

        <div
          v-if="loading"
          class="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-black/35 text-white/80"
        >
          <Loader2 class="h-6 w-6 animate-spin text-primary" />
          <span class="text-[11px]">加载清单与首个切片…</span>
        </div>

        <div
          v-if="error"
          class="absolute inset-0 flex items-center justify-center bg-black/72 p-6 text-center"
        >
          <div class="max-w-md">
            <AlertTriangle class="mx-auto h-7 w-7 text-amber-400" />
            <p class="mt-2 text-sm font-medium text-white">预览失败</p>
            <p class="mt-1 text-xs leading-5 text-white/65">{{ error }}</p>
            <Button
              variant="outline"
              size="sm"
              class="mt-3 border-white/20 bg-white/5 text-white hover:bg-white/10"
              @click="reload"
            >
              <RefreshCw class="h-3.5 w-3.5" />
              重试
            </Button>
          </div>
        </div>
      </div>
    </div>

    <aside class="rounded-2xl border border-border/80 bg-card/80 p-4 shadow-sm">
      <div class="flex items-center gap-2">
        <KeyRound class="h-4 w-4 text-primary" />
        <h3 class="text-xs font-semibold">播放信息</h3>
      </div>
      <dl class="mt-4 space-y-3 text-[11px]">
        <div>
          <dt class="text-muted-foreground">Variant</dt>
          <dd class="mt-1 font-medium">
            {{
              selectedVariant
                ? `${formatResolution(
                    selectedVariant.width,
                    selectedVariant.height
                  )} · ${formatBitrate(selectedVariant.bandwidth)}`
                : '单码率 Media Playlist'
            }}
          </dd>
        </div>
        <div>
          <dt class="text-muted-foreground">Codecs</dt>
          <dd class="mt-1 break-words font-mono text-[10px]">
            {{ codecLabel(selectedVariant?.codecs) }}
          </dd>
        </div>
        <div>
          <dt class="text-muted-foreground">音频</dt>
          <dd class="mt-1 flex items-center gap-1.5 font-medium">
            <Waves class="h-3.5 w-3.5 text-primary" />
            {{
              selectedAudio
                ? `${selectedAudio.name}${selectedAudio.language ? ` · ${selectedAudio.language}` : ''}`
                : 'Variant 内置音轨'
            }}
          </dd>
        </div>
        <div>
          <dt class="text-muted-foreground">容器 / 加密</dt>
          <dd class="mt-1 font-medium">
            {{ containerLabel(result.container) }} ·
            {{ result.encrypted ? 'AES-128' : '明文' }}
          </dd>
        </div>
        <div>
          <dt class="text-muted-foreground">预览地址</dt>
          <dd
            class="mt-1 break-all font-mono text-[10px] leading-4 text-muted-foreground"
            :title="result.finalUrl"
          >
            {{ shortUrl(result.finalUrl, 150) }}
          </dd>
        </div>
      </dl>

      <div class="mt-4 rounded-xl border border-primary/15 bg-primary/5 p-3">
        <p class="text-[10px] font-medium text-primary">本地网络桥</p>
        <p class="mt-1 text-[10px] leading-4 text-muted-foreground">
          清单、密钥和切片都由主进程请求，请求头与系统代理对预览同样生效。
          预览失败不会影响切片列表与导出。
        </p>
      </div>
    </aside>
  </div>
</template>

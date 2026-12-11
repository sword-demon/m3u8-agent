<script setup lang="ts">
import {
  AlertTriangle,
  Check,
  Download,
  FolderOpen,
  Gauge,
  HardDriveDownload,
  Loader2,
  Pause,
  Play,
  RotateCcw,
  Square
} from 'lucide-vue-next'
import { computed, ref, watch } from 'vue'
import type { AppSettings } from '@shared/types'
import {
  twitterFileName,
  type TwitterDownloadSnapshot,
  type TwitterMedia,
  type TwitterTweetResult,
  type TwitterVideoVariant
} from '@shared/twitter'
import { formatBitrate, formatBytes, formatPercent, formatResolution, formatSpeed } from '@/lib/format'
import Badge from './ui/Badge.vue'
import Button from './ui/Button.vue'
import Input from './ui/Input.vue'
import Progress from './ui/Progress.vue'

const props = defineProps<{
  result: TwitterTweetResult
  media?: TwitterMedia
  variant?: TwitterVideoVariant
  settings: AppSettings
  snapshot: TwitterDownloadSnapshot
}>()

const emit = defineEmits<{
  (event: 'start', payload: { outputPath: string }): void
  (event: 'pause'): void
  (event: 'resume'): void
  (event: 'cancel'): void
  (event: 'retry'): void
  (event: 'open'): void
  (event: 'play-local'): void
}>()

const fileName = ref('')
const lastDirectory = ref(props.settings.outputDir)

const mediaIndex = computed(() => {
  const index = props.result.media.findIndex(
    (item) => item.id === props.media?.id
  )
  return index >= 0 ? index : 0
})

const hasActiveJob = computed(() => props.snapshot.canCancel)
const isCompleted = computed(() => props.snapshot.status === 'completed')
const isFailed = computed(() => props.snapshot.status === 'failed')
const isTerminal = computed(() =>
  ['completed', 'failed', 'cancelled'].includes(props.snapshot.status)
)
const canStart = computed(() => Boolean(props.variant) && !hasActiveJob.value)
const startLabel = computed(() => (isTerminal.value ? '重新下载' : '开始下载'))

const variantLabel = computed(() => {
  if (!props.variant) {
    return '无可用 MP4 变体'
  }
  return `${formatResolution(props.variant.width, props.variant.height)} · ${formatBitrate(
    props.variant.bitrate ?? 0
  )}`
})

const statusLabel = computed(() => {
  const labels: Record<TwitterDownloadSnapshot['status'], string> = {
    idle: '待开始',
    preparing: '准备中',
    downloading: '下载中',
    paused: '已暂停',
    finalizing: '收尾中',
    completed: '已完成',
    failed: '失败',
    cancelled: '已取消'
  }
  return labels[props.snapshot.status]
})

const statusVariant = computed(() => {
  if (props.snapshot.status === 'completed') return 'success' as const
  if (props.snapshot.status === 'failed') return 'destructive' as const
  if (props.snapshot.status === 'paused') return 'warning' as const
  if (hasActiveJob.value) return 'default' as const
  return 'outline' as const
})

watch(
  () => [props.result.tweetId, props.variant?.url, props.media?.id],
  () => {
    if (hasActiveJob.value) {
      return
    }
    fileName.value = twitterFileName(
      props.result.author.screenName,
      props.result.tweetId,
      props.variant?.height,
      props.result.media.length > 1 ? mediaIndex.value + 1 : undefined
    )
  },
  { immediate: true }
)

watch(
  () => props.settings.outputDir,
  (value) => {
    lastDirectory.value = value || lastDirectory.value
  }
)

async function chooseAndStart(): Promise<void> {
  if (!canStart.value) {
    return
  }
  const picked = await window.api.chooseSavePath({
    suggestedName: fileName.value,
    directory: lastDirectory.value || props.settings.outputDir
  })
  if (picked.canceled || !picked.filePath) {
    return
  }
  fileName.value = picked.filePath.split(/[\\/]/).pop() || fileName.value
  lastDirectory.value = picked.directory || lastDirectory.value
  emit('start', { outputPath: picked.filePath })
}
</script>

<template>
  <section
    data-testid="twitter-download-bar"
    class="w-full min-w-0 overflow-hidden border-t border-border/70 bg-background px-6 py-3"
  >
    <div class="mx-auto w-full min-w-0 max-w-[1400px]">
      <div
        class="flex min-w-0 flex-col gap-3 rounded-2xl border border-border/80 bg-card/90 p-3.5 shadow-lg shadow-black/[0.03]"
      >
        <div class="flex flex-wrap items-center gap-2 border-b border-border/60 pb-2.5">
          <span class="text-[9px] uppercase tracking-wider text-muted-foreground">
            推文媒体
          </span>
          <span
            class="rounded-md border border-border/70 bg-background/50 px-2 py-1 text-[10px] text-muted-foreground"
          >
            {{ variantLabel }}
          </span>
          <Badge v-if="media?.kind === 'animated_gif'" variant="warning">
            GIF · 无音轨
          </Badge>
          <span class="ml-auto text-[9px] text-muted-foreground/70">
            直连 X 自有 CDN 下载 MP4，不经过第三方中转
          </span>
        </div>

        <div class="flex flex-col gap-3 xl:flex-row xl:items-center">
          <div class="flex min-w-0 items-center gap-2.5">
            <div
              class="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary"
            >
              <HardDriveDownload class="h-4 w-4" />
            </div>
            <div class="min-w-0">
              <div class="flex items-center gap-2">
                <h3 class="text-xs font-semibold">下载推文视频</h3>
                <Badge :variant="statusVariant">{{ statusLabel }}</Badge>
                <Badge v-if="isCompleted" variant="success">可播放</Badge>
              </div>
              <p class="mt-0.5 truncate text-[10px] text-muted-foreground">
                {{ variantLabel }}
                <span v-if="snapshot.totalBytes">
                  · {{ formatBytes(snapshot.totalBytes) }}
                </span>
              </p>
            </div>
          </div>

          <div class="grid min-w-0 flex-1 gap-2 sm:grid-cols-2 xl:grid-cols-[minmax(0,1fr)_minmax(0,auto)]">
            <div class="flex min-w-0 flex-col gap-1">
              <div class="flex items-center gap-1.5">
                <span class="text-[9px] uppercase tracking-wider text-muted-foreground">
                  文件名
                </span>
                <span
                  v-if="lastDirectory"
                  class="truncate text-[9px] text-muted-foreground/70"
                  :title="lastDirectory"
                >
                  · {{ lastDirectory }}
                </span>
              </div>
              <Input
                :model-value="fileName"
                class="h-8 text-[11px]"
                :disabled="hasActiveJob"
                @update:model-value="fileName = $event"
              />
            </div>

            <div class="flex min-w-0 flex-wrap items-end justify-end gap-1.5">
              <Button
                v-if="!hasActiveJob"
                class="h-8 rounded-lg px-3 text-xs"
                :disabled="!canStart"
                @click="chooseAndStart"
              >
                <Download class="h-3.5 w-3.5" />
                {{ startLabel }}
              </Button>
              <Button
                v-if="snapshot.canPause"
                variant="outline"
                class="h-8 rounded-lg px-3 text-xs"
                @click="emit('pause')"
              >
                <Pause class="h-3.5 w-3.5" />
                暂停
              </Button>
              <Button
                v-if="snapshot.canResume"
                class="h-8 rounded-lg px-3 text-xs"
                @click="emit('resume')"
              >
                <Play class="h-3.5 w-3.5" />
                继续
              </Button>
              <Button
                v-if="snapshot.canCancel"
                variant="outline"
                class="h-8 rounded-lg px-3 text-xs"
                @click="emit('cancel')"
              >
                <Square class="h-3 w-3" />
                取消
              </Button>
              <Button
                v-if="isFailed"
                class="h-8 rounded-lg px-3 text-xs"
                @click="emit('retry')"
              >
                <RotateCcw class="h-3.5 w-3.5" />
                重试
              </Button>
              <Button
                v-if="isCompleted"
                variant="outline"
                class="h-8 rounded-lg px-3 text-xs"
                @click="emit('play-local')"
              >
                <Play class="h-3.5 w-3.5" />
                在应用内播放
              </Button>
              <Button
                v-if="isCompleted"
                variant="ghost"
                size="icon"
                class="h-8 w-8"
                title="打开文件"
                @click="emit('open')"
              >
                <FolderOpen class="h-3.5 w-3.5" />
              </Button>
            </div>
          </div>
        </div>

        <div class="flex items-center gap-2">
          <Progress :model-value="snapshot.percent" class="flex-1" />
          <span
            class="w-10 text-right font-mono text-[10px] tabular-nums text-muted-foreground"
          >
            {{ formatPercent(snapshot.percent) }}
          </span>
        </div>

        <div class="flex flex-wrap items-center gap-x-4 gap-y-1 text-[10px] text-muted-foreground">
          <span class="inline-flex items-center gap-1">
            <Loader2
              v-if="snapshot.status === 'downloading' || snapshot.status === 'preparing'"
              class="h-3 w-3 animate-spin text-primary"
            />
            <Gauge v-else class="h-3 w-3" />
            {{ snapshot.message }}
          </span>
          <span class="font-mono tabular-nums">
            {{ formatBytes(snapshot.bytesDownloaded) }}
            <template v-if="snapshot.totalBytes">
              / {{ formatBytes(snapshot.totalBytes) }}
            </template>
          </span>
          <span v-if="snapshot.speedBytesPerSecond > 0" class="font-mono tabular-nums">
            {{ formatSpeed(snapshot.speedBytesPerSecond) }}
          </span>
          <span
            v-if="snapshot.outputPath"
            class="max-w-[38vw] truncate font-mono text-muted-foreground/75"
            :title="snapshot.outputPath"
          >
            {{ snapshot.outputPath }}
          </span>
          <span
            v-if="snapshot.error"
            class="inline-flex items-center gap-1 text-destructive"
            :title="snapshot.error"
          >
            <AlertTriangle class="h-3 w-3" />
            {{ snapshot.error }}
          </span>
          <span v-if="isCompleted" class="ml-auto inline-flex items-center gap-1 text-success">
            <Check class="h-3 w-3" />
            下载完成
          </span>
        </div>
      </div>
    </div>
  </section>
</template>

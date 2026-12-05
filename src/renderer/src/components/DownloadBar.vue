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
  Settings2,
  Square
} from 'lucide-vue-next'
import { computed, ref, watch } from 'vue'
import type {
  AppSettings,
  DownloadSnapshot,
  FfmpegStatus,
  InspectResult,
  TranscodeMode
} from '@shared/types'
import { defaultFileName } from '@shared/filename'
import { audioOptionsForVariant } from '@shared/selection'
import { pushToast } from '@/composables/useToast'
import {
  formatBitrate,
  formatBytes,
  formatPercent,
  formatResolution,
  formatSpeed
} from '@/lib/format'
import Badge from './ui/Badge.vue'
import Button from './ui/Button.vue'
import Input from './ui/Input.vue'
import Progress from './ui/Progress.vue'

const props = defineProps<{
  result: InspectResult
  settings: AppSettings
  ffmpeg: FfmpegStatus | null
  snapshot: DownloadSnapshot
}>()

const emit = defineEmits<{
  (event: 'update:variantId', value: string): void
  (event: 'update:audioId', value: string): void
  (
    event: 'start',
    payload: {
      outputPath: string
      concurrency: number
      transcodeMode: TranscodeMode
    }
  ): void
  (event: 'pause'): void
  (event: 'resume'): void
  (event: 'cancel'): void
  (event: 'retry'): void
  (event: 'open'): void
  (event: 'reveal'): void
  (event: 'play-local'): void
  (event: 'open-settings'): void
}>()

const fileName = ref('')
const concurrency = ref(props.settings.concurrency)
const transcodeMode = ref<TranscodeMode>('remux')
const lastDirectory = ref(props.settings.outputDir)

const selectedVariant = computed(() =>
  props.result.variants.find(
    (variant) => variant.id === props.result.selectedVariantId
  )
)

const audioOptions = computed(() =>
  audioOptionsForVariant(selectedVariant.value, props.result.audioRenditions)
)

const isMaster = computed(() => props.result.isMaster)
const hasActiveJob = computed(() =>
  ['preparing', 'downloading', 'paused', 'finalizing'].includes(
    props.snapshot.status
  )
)
const isCompleted = computed(() => props.snapshot.status === 'completed')
const isFailed = computed(() => props.snapshot.status === 'failed')
const canStart = computed(
  () =>
    Boolean(props.ffmpeg?.available) &&
    !hasActiveJob.value &&
    !isCompleted.value &&
    !isFailed.value
)

const variantLabel = computed(() => {
  if (!selectedVariant.value) {
    return '单码率 Media Playlist'
  }
  return `${formatResolution(
    selectedVariant.value.width,
    selectedVariant.value.height
  )} · ${formatBitrate(selectedVariant.value.bandwidth)}`
})

const statusLabel = computed(() => {
  const labels: Record<DownloadSnapshot['status'], string> = {
    idle: '待开始',
    preparing: '准备中',
    downloading: '下载中',
    paused: '已暂停',
    finalizing: '封装中',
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
  () => [
    props.result.sessionId,
    props.result.title,
    selectedVariant.value?.height
  ],
  () => {
    fileName.value = defaultFileName(
      props.result.title,
      selectedVariant.value?.height
    )
  },
  { immediate: true }
)

watch(
  () => props.settings.concurrency,
  (value) => {
    if (!hasActiveJob.value) {
      concurrency.value = value
    }
  }
)

function updateFileName(value: string): void {
  fileName.value = value
}

function updateConcurrency(value: string): void {
  const parsed = Number(value)
  concurrency.value = Math.min(
    32,
    Math.max(1, Number.isFinite(parsed) ? Math.round(parsed) : 8)
  )
}

async function chooseAndStart(): Promise<void> {
  if (!canStart.value) {
    if (!props.ffmpeg?.available) {
      pushToast('需要 ffmpeg 才能导出 MP4', {
        description: '请检查设置中的 ffmpeg 状态',
        variant: 'destructive'
      })
    }
    return
  }

  const result = await window.api.chooseSavePath({
    suggestedName: fileName.value,
    directory: lastDirectory.value || props.settings.outputDir
  })
  if (result.canceled || !result.filePath) {
    return
  }

  fileName.value = result.filePath.split(/[\\/]/).pop() || fileName.value
  lastDirectory.value = result.directory || lastDirectory.value
  emit('start', {
    outputPath: result.filePath,
    concurrency: concurrency.value,
    transcodeMode: transcodeMode.value
  })
}
</script>

<template>
  <section
    data-testid="download-bar"
    class="w-full min-w-0 overflow-hidden border-t border-border/70 bg-background px-6 py-3"
  >
    <div class="mx-auto w-full min-w-0 max-w-[1400px]">
      <div
        class="flex min-w-0 flex-col gap-3 rounded-2xl border border-border/80 bg-card/90 p-3.5 shadow-lg shadow-black/[0.03]"
      >
        <div class="flex flex-wrap items-center gap-2 border-b border-border/60 pb-2.5">
          <span class="text-[9px] uppercase tracking-wider text-muted-foreground">
            下载选择
          </span>
          <select
            v-if="isMaster && result.variants.length > 1"
            :value="result.selectedVariantId || ''"
            class="h-7 max-w-[260px] rounded-md border border-input bg-background/70 px-2 text-[10px] outline-none focus:border-primary/50"
            :disabled="hasActiveJob"
            @change="
              emit(
                'update:variantId',
                ($event.target as HTMLSelectElement).value
              )
            "
          >
            <option
              v-for="variant in result.variants"
              :key="variant.id"
              :value="variant.id"
            >
              {{ variant.label }}
            </option>
          </select>
          <span
            v-else
            class="rounded-md border border-border/70 bg-background/50 px-2 py-1 text-[10px] text-muted-foreground"
          >
            {{ variantLabel }}
          </span>
          <select
            v-if="audioOptions.length > 1"
            :value="result.selectedAudioId || ''"
            class="h-7 max-w-[220px] rounded-md border border-input bg-background/70 px-2 text-[10px] outline-none focus:border-primary/50"
            :disabled="hasActiveJob"
            @change="
              emit(
                'update:audioId',
                ($event.target as HTMLSelectElement).value
              )
            "
          >
            <option
              v-for="audio in audioOptions"
              :key="audio.id"
              :value="audio.id"
            >
              {{ audio.name }}{{ audio.language ? ` · ${audio.language}` : '' }}
            </option>
          </select>
          <span
            v-else-if="audioOptions.length === 1"
            class="text-[10px] text-muted-foreground"
          >
            {{ audioOptions[0].name }}
          </span>
          <span class="ml-auto text-[9px] text-muted-foreground/70">
            预览按远端清单播放，下载按这里的选择导出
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
                <h3 class="text-xs font-semibold">导出 MP4</h3>
                <Badge :variant="statusVariant">{{ statusLabel }}</Badge>
                <Badge v-if="isCompleted" variant="success">可播放</Badge>
              </div>
              <p class="mt-0.5 truncate text-[10px] text-muted-foreground">
                {{ variantLabel }}
                <span v-if="result.audioSegmentCount > 0"> · 独立音轨已选择</span>
              </p>
            </div>
          </div>

          <div class="grid min-w-0 flex-1 gap-2 sm:grid-cols-2 xl:grid-cols-[minmax(0,1.2fr)_112px_148px_minmax(0,auto)]">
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
                @update:model-value="updateFileName"
              />
            </div>

            <div class="flex min-w-0 flex-col gap-1">
              <span class="text-[9px] uppercase tracking-wider text-muted-foreground">
                并发
              </span>
              <select
                data-testid="concurrency-select"
                :value="concurrency"
                class="h-8 rounded-lg border border-input bg-background/70 px-2 text-[11px] outline-none focus:border-primary/50"
                :disabled="hasActiveJob"
                @change="updateConcurrency(($event.target as HTMLSelectElement).value)"
              >
                <option v-for="item in [2, 4, 6, 8, 12, 16, 24, 32]" :key="item" :value="item">
                  {{ item }} 路
                </option>
              </select>
            </div>

            <div class="flex min-w-0 flex-col gap-1">
              <span class="text-[9px] uppercase tracking-wider text-muted-foreground">
                输出
              </span>
              <div class="flex h-8 rounded-lg border border-input bg-background/70 p-0.5">
                <button
                  class="flex-1 rounded-md px-1.5 text-[10px] transition"
                  :class="
                    transcodeMode === 'remux'
                      ? 'bg-background text-foreground shadow-sm'
                      : 'text-muted-foreground'
                  "
                  :disabled="hasActiveJob"
                  @click="transcodeMode = 'remux'"
                >
                  快速封装
                </button>
                <button
                  class="flex-1 rounded-md px-1.5 text-[10px] transition"
                  :class="
                    transcodeMode === 'compatible'
                      ? 'bg-background text-foreground shadow-sm'
                      : 'text-muted-foreground'
                  "
                  :disabled="hasActiveJob"
                  @click="transcodeMode = 'compatible'"
                >
                  兼容转码
                </button>
              </div>
            </div>

            <div class="flex min-w-0 flex-wrap items-end justify-end gap-1.5">
              <Button
                v-if="!hasActiveJob && !isCompleted"
                class="h-8 rounded-lg px-3 text-xs"
                :disabled="!canStart"
                @click="chooseAndStart"
              >
                <Download class="h-3.5 w-3.5" />
                开始下载
              </Button>
              <Button
                v-if="snapshot.canPause"
                variant="outline"
                class="h-8 rounded-lg px-3 text-xs"
                @click="$emit('pause')"
              >
                <Pause class="h-3.5 w-3.5" />
                暂停
              </Button>
              <Button
                v-if="snapshot.canResume"
                class="h-8 rounded-lg px-3 text-xs"
                @click="$emit('resume')"
              >
                <Play class="h-3.5 w-3.5" />
                继续
              </Button>
              <Button
                v-if="snapshot.canCancel"
                variant="outline"
                class="h-8 rounded-lg px-3 text-xs"
                @click="$emit('cancel')"
              >
                <Square class="h-3 w-3" />
                取消
              </Button>
              <Button
                v-if="isFailed"
                class="h-8 rounded-lg px-3 text-xs"
                @click="$emit('retry')"
              >
                <RotateCcw class="h-3.5 w-3.5" />
                重试
              </Button>
              <Button
                v-if="isCompleted"
                variant="outline"
                class="h-8 rounded-lg px-3 text-xs"
                @click="$emit('play-local')"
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
                @click="$emit('open')"
              >
                <FolderOpen class="h-3.5 w-3.5" />
              </Button>
              <Button
                variant="ghost"
                size="icon"
                class="h-8 w-8"
                title="设置"
                @click="$emit('open-settings')"
              >
                <Settings2 class="h-3.5 w-3.5" />
              </Button>
            </div>
          </div>
        </div>

        <div class="flex items-center gap-2">
          <Progress :model-value="snapshot.percent" class="flex-1" />
          <span class="w-10 text-right font-mono text-[10px] tabular-nums text-muted-foreground">
            {{ formatPercent(snapshot.percent) }}
          </span>
        </div>

        <div class="flex flex-wrap items-center gap-x-4 gap-y-1 text-[10px] text-muted-foreground">
          <span class="inline-flex items-center gap-1">
            <Loader2
              v-if="snapshot.status === 'downloading' || snapshot.status === 'preparing' || snapshot.status === 'finalizing'"
              class="h-3 w-3 animate-spin text-primary"
            />
            <Gauge v-else class="h-3 w-3" />
            {{ snapshot.message }}
          </span>
          <span class="font-mono tabular-nums">
            {{ snapshot.completedSegments }} / {{ snapshot.totalSegments }} 切片
          </span>
          <span class="font-mono tabular-nums">
            {{ formatBytes(snapshot.bytesDownloaded) }}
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
          <span
            v-if="!ffmpeg?.available"
            class="ml-auto inline-flex items-center gap-1 text-amber-600 dark:text-amber-400"
          >
            <AlertTriangle class="h-3 w-3" />
            未找到 ffmpeg
          </span>
          <span v-if="isCompleted" class="ml-auto inline-flex items-center gap-1 text-success">
            <Check class="h-3 w-3" />
            导出完成
          </span>
        </div>
      </div>
    </div>
  </section>
</template>

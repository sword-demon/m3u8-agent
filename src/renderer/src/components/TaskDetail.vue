<script setup lang="ts">
import { PlayCircle } from 'lucide-vue-next'
import { computed, ref, watch } from 'vue'
import type { AppSettings, DownloadSegmentState } from '@shared/types'
import type { TaskResult, TaskSnapshot } from '@shared/tasks'
import { pushToast } from '@/composables/useToast'
import PreviewPane from './PreviewPane.vue'
import SegmentTable from './SegmentTable.vue'
import SummaryStrip from './SummaryStrip.vue'
import TaskProgress from './TaskProgress.vue'
import TwitterResultPanel from './TwitterResultPanel.vue'
import Button from './ui/Button.vue'

const props = defineProps<{
  task: TaskSnapshot
  result?: TaskResult
  segments: Record<number, DownloadSegmentState>
  settings: AppSettings
}>()

const emit = defineEmits<{
  (event: 'pause'): void
  (event: 'resume'): void
  (event: 'cancel'): void
  (event: 'retry'): void
  (event: 'remove'): void
  (event: 'open'): void
  (event: 'open-dir'): void
  (event: 'open-hls', url: string): void
}>()

const localMediaUrl = ref<string | undefined>(undefined)

const tweetSelection = computed(() => {
  if (props.result?.kind !== 'tweet') {
    return null
  }
  const media = props.result.result.media.find(
    (item) => item.variants.length > 0
  )
  const variant = media?.variants[0]
  if (!media || !variant) {
    return null
  }
  return { mediaId: media.id, variantUrl: variant.url }
})

const canPlayLocal = computed(
  () => props.task.status === 'completed' && Boolean(props.task.outputPath)
)

const awaitingResult = computed(
  () => props.task.hasResult && !props.result
)

watch(
  () => props.task.taskId,
  () => {
    localMediaUrl.value = undefined
  }
)

watch(
  () => props.task.outputPath,
  (path, previous) => {
    if (previous && path !== previous) {
      localMediaUrl.value = undefined
    }
  }
)

async function playLocal(): Promise<void> {
  const outputPath = props.task.outputPath
  if (!outputPath) {
    return
  }
  try {
    localMediaUrl.value = await window.api.getLocalMediaUrl(outputPath)
  } catch (error) {
    const message =
      error instanceof Error ? error.message : String(error ?? '')
    pushToast('无法加载本地文件', {
      description: message || '未知错误',
      variant: 'destructive'
    })
  }
}
</script>

<template>
  <section
    data-testid="task-detail"
    :data-task-id="task.taskId"
    :data-kind="task.kind"
    :data-status="task.status"
    class="min-h-0"
  >
    <TaskProgress
      :snapshot="task"
      @pause="emit('pause')"
      @resume="emit('resume')"
      @cancel="emit('cancel')"
      @retry="emit('retry')"
      @remove="emit('remove')"
      @open="emit('open')"
      @open-dir="emit('open-dir')"
    />

    <div
      v-if="canPlayLocal"
      class="mt-3 flex items-center justify-end"
    >
      <Button
        size="sm"
        variant="outline"
        data-testid="task-play-local"
        @click="playLocal"
      >
        <PlayCircle class="h-3.5 w-3.5" />
        在应用内播放
      </Button>
    </div>

    <div v-if="awaitingResult" class="mt-4 text-xs text-muted-foreground">
      正在加载解析结果…
    </div>

    <template v-if="result?.kind === 'hls'">
      <SummaryStrip :result="result.result" />
      <PreviewPane
        :result="result.result"
        :local-media-url="localMediaUrl"
      />
      <SegmentTable
        :segments="result.result.segments"
        :progress="segments"
        :density="settings.listDensity"
      />
    </template>

    <TwitterResultPanel
      v-else-if="result?.kind === 'tweet'"
      :result="result.result"
      :selected-media-id="tweetSelection?.mediaId ?? null"
      :selected-variant-url="tweetSelection?.variantUrl ?? null"
      :local-media-url="localMediaUrl"
      :disabled="true"
      @open-hls="emit('open-hls', $event)"
    />

    <div v-else-if="result?.kind === 'channels' || result?.kind === 'douyin'" class="mt-3 space-y-2 rounded-2xl border border-border/70 bg-card/80 p-4">
      <p v-if="result.result.title" class="whitespace-pre-wrap break-words text-sm font-medium">{{ result.result.title }}</p>
      <p v-if="result.result.author" class="text-xs text-muted-foreground">{{ result.result.author }}</p>
      <video
        v-if="localMediaUrl"
        :src="localMediaUrl"
        class="mx-auto max-h-[60vh] max-w-full rounded-xl"
        controls
        autoplay
      />
    </div>
  </section>
</template>

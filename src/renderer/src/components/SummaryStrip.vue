<script setup lang="ts">
import {
  Clock3,
  Layers3,
  ListVideo,
  Radio,
  ShieldCheck,
  Waves
} from 'lucide-vue-next'
import { computed } from 'vue'
import type { InspectResult } from '@shared/types'
import {
  containerLabel,
  formatBitrate,
  formatDuration,
  formatResolution,
  hostFromUrl,
  shortUrl
} from '@/lib/format'
import Badge from './ui/Badge.vue'

const props = defineProps<{
  result: InspectResult
}>()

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

const metrics = computed(() => [
  {
    label: '总时长',
    value: formatDuration(props.result.duration),
    icon: Clock3
  },
  {
    label: '视频切片',
    value: String(props.result.segmentCount),
    icon: ListVideo
  },
  {
    label: 'Variant',
    value: String(props.result.variants.length || 1),
    icon: Layers3
  },
  {
    label: '音频切片',
    value: String(props.result.audioSegmentCount || 0),
    icon: Waves
  }
])
</script>

<template>
  <section class="mt-4 animate-fade-up">
    <div class="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
      <div class="min-w-0">
        <div class="flex flex-wrap items-center gap-1.5">
          <Badge variant="success">
            <ShieldCheck class="h-3 w-3" />
            {{ result.encrypted ? 'AES-128' : '未加密' }}
          </Badge>
          <Badge variant="outline">{{ containerLabel(result.container) }}</Badge>
          <Badge variant="outline">
            {{ result.isMaster ? 'MASTER' : 'MEDIA' }}
          </Badge>
          <Badge v-if="result.audioSegmentCount > 0" variant="default">
            独立音轨
          </Badge>
          <Badge v-if="!result.hasEndList" variant="warning">
            非完整 VOD
          </Badge>
        </div>
        <h2 class="mt-2 truncate text-xl font-semibold tracking-tight">
          {{ result.title }}
        </h2>
        <p class="mt-1 truncate font-mono text-[10px] text-muted-foreground">
          {{ hostFromUrl(result.finalUrl) }} · {{ shortUrl(result.finalUrl, 96) }}
        </p>
      </div>

      <div class="flex flex-wrap gap-1.5 text-[11px] text-muted-foreground">
        <span
          v-if="selectedVariant"
          class="rounded-lg border border-border/70 bg-card/70 px-2.5 py-1.5"
        >
          {{ formatResolution(selectedVariant.width, selectedVariant.height) }}
          · {{ formatBitrate(selectedVariant.bandwidth) }}
        </span>
        <span
          v-if="selectedAudio"
          class="rounded-lg border border-border/70 bg-card/70 px-2.5 py-1.5"
        >
          {{ selectedAudio.name }}{{ selectedAudio.language ? ` · ${selectedAudio.language}` : '' }}
        </span>
        <span
          v-if="result.selectedVariantId"
          class="rounded-lg border border-border/70 bg-card/70 px-2.5 py-1.5"
        >
          <Radio class="mr-1 inline h-3 w-3" />
          {{ result.targetDuration }}s 目标切片
        </span>
      </div>
    </div>

    <div class="mt-4 grid grid-cols-2 gap-2 lg:grid-cols-4">
      <div
        v-for="metric in metrics"
        :key="metric.label"
        class="rounded-xl border border-border/70 bg-card/70 px-3.5 py-3 shadow-sm"
      >
        <div class="flex items-center gap-2 text-[10px] text-muted-foreground">
          <component :is="metric.icon" class="h-3.5 w-3.5" />
          {{ metric.label }}
        </div>
        <p class="mt-1.5 text-lg font-semibold tabular-nums tracking-tight">
          {{ metric.value }}
        </p>
      </div>
    </div>

    <div
      v-if="result.warnings.length > 0"
      class="mt-3 rounded-xl border border-amber-500/25 bg-amber-500/8 px-3.5 py-2.5 text-[11px] leading-5 text-amber-700 dark:text-amber-300"
    >
      {{ result.warnings.join('；') }}
    </div>
  </section>
</template>

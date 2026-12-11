<script setup lang="ts">
import {
  AlertTriangle,
  CalendarDays,
  Film,
  Clapperboard,
  ImageOff,
  Layers3,
  Timer,
  Tv
} from 'lucide-vue-next'
import { computed, reactive } from 'vue'
import type {
  TwitterMedia,
  TwitterTweetResult,
  TwitterVideoVariant
} from '@shared/twitter'
import { formatBitrate, formatDuration, formatResolution } from '@/lib/format'
import Badge from './ui/Badge.vue'
import Button from './ui/Button.vue'

const props = defineProps<{
  result: TwitterTweetResult
  selectedMediaId: string | null
  selectedVariantUrl: string | null
  localMediaUrl?: string
  disabled?: boolean
}>()

const emit = defineEmits<{
  (event: 'select-media', mediaId: string): void
  (event: 'select-variant', variantUrl: string): void
  (event: 'open-hls', url: string): void
}>()

const posterFailed = reactive<Record<string, boolean>>({})

const selectedMedia = computed<TwitterMedia | undefined>(() => {
  const media = props.result.media
  return media.find((item) => item.id === props.selectedMediaId) ?? media[0]
})

const selectedMediaIndex = computed(() =>
  props.result.media.findIndex((item) => item.id === selectedMedia.value?.id)
)

const selectedVariant = computed<TwitterVideoVariant | undefined>(() => {
  const media = selectedMedia.value
  if (!media) {
    return undefined
  }
  return (
    media.variants.find((item) => item.url === props.selectedVariantUrl) ??
    media.variants[0]
  )
})

const createdLabel = computed(() => {
  if (!props.result.createdAt) {
    return undefined
  }
  const date = new Date(props.result.createdAt)
  if (Number.isNaN(date.getTime())) {
    return undefined
  }
  return date.toLocaleString('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit'
  })
})

const mediaKindLabel = computed(() =>
  selectedMedia.value?.kind === 'animated_gif' ? 'GIF' : '视频'
)

function variantLabel(variant: TwitterVideoVariant): string {
  const resolution = formatResolution(variant.width, variant.height)
  return `${resolution} · ${formatBitrate(variant.bitrate ?? 0)}`
}

function mediaLabel(media: TwitterMedia): string {
  if (media.kind === 'animated_gif') {
    return 'GIF'
  }
  return media.height ? `${media.height}p` : '视频'
}
</script>

<template>
  <section
    data-testid="twitter-result"
    class="mt-4 flex min-w-0 flex-col gap-3 animate-fade-up"
  >
    <div
      class="flex min-w-0 flex-col gap-4 rounded-2xl border border-border/80 bg-card/85 p-4 shadow-sm"
    >
      <div class="flex flex-wrap items-start gap-3">
        <div
          class="relative flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-full border border-border/70 bg-gradient-to-br from-primary/25 via-secondary to-muted text-sm font-semibold text-primary"
        >
          <img
            v-if="result.author.avatarUrl && !posterFailed['avatar']"
            :src="result.author.avatarUrl"
            alt=""
            class="h-full w-full object-cover"
            referrerpolicy="no-referrer"
            @error="posterFailed['avatar'] = true"
          />
          <span v-else>
            {{ result.author.name.slice(0, 1) }}
          </span>
        </div>

        <div class="min-w-0 flex-1">
          <div class="flex flex-wrap items-center gap-2">
            <h2 class="truncate text-sm font-semibold">
              {{ result.author.name }}
            </h2>
            <span
              data-testid="twitter-handle"
              class="truncate text-xs text-muted-foreground"
            >
              @{{ result.author.screenName }}
            </span>
            <Badge variant="outline">推文 {{ result.tweetId }}</Badge>
          </div>
          <div class="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px] text-muted-foreground">
            <span v-if="createdLabel" class="inline-flex items-center gap-1">
              <CalendarDays class="h-3 w-3" />
              {{ createdLabel }}
            </span>
            <span class="inline-flex items-center gap-1">
              <Layers3 class="h-3 w-3" />
              {{ result.media.length }} 个媒体
            </span>
            <span class="text-muted-foreground/70">
              仅解析用户主动粘贴的单条公开推文
            </span>
          </div>
        </div>
      </div>

      <p
        v-if="result.text"
        class="line-clamp-3 text-sm leading-6 text-foreground/90"
        :title="result.text"
      >
        {{ result.text }}
      </p>

      <div
        v-for="warning in result.warnings"
        :key="warning"
        class="flex items-start gap-1.5 rounded-lg border border-amber-500/25 bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-600 dark:text-amber-400"
      >
        <AlertTriangle class="mt-0.5 h-3 w-3 shrink-0" />
        {{ warning }}
      </div>

      <div
        v-if="result.media.length > 1"
        class="flex flex-wrap items-center gap-1.5"
      >
        <span class="text-[9px] uppercase tracking-wider text-muted-foreground">
          媒体
        </span>
        <button
          v-for="(media, index) in result.media"
          :key="media.id"
          :data-testid="`twitter-media-${index + 1}`"
          class="rounded-md border px-2 py-1 text-[10px] transition disabled:cursor-not-allowed disabled:opacity-45"
          :class="
            media.id === selectedMedia?.id
              ? 'border-primary/50 bg-primary/10 text-primary'
              : 'border-border/70 bg-background/50 text-muted-foreground hover:text-foreground'
          "
          :disabled="disabled"
          @click="emit('select-media', media.id)"
        >
          #{{ index + 1 }} · {{ mediaLabel(media) }}
        </button>
      </div>

      <div class="grid min-w-0 gap-3 lg:grid-cols-[260px_minmax(0,1fr)]">
        <div
          class="relative aspect-video w-full overflow-hidden rounded-xl border border-border/70 bg-gradient-to-br from-primary/15 via-secondary to-muted"
        >
          <img
            v-if="selectedMedia?.posterUrl && !posterFailed[selectedMedia.id]"
            :src="selectedMedia.posterUrl"
            alt=""
            class="h-full w-full object-cover"
            referrerpolicy="no-referrer"
            @error="posterFailed[selectedMedia.id] = true"
          />
          <div
            v-else
            class="flex h-full w-full flex-col items-center justify-center gap-1 text-muted-foreground"
          >
            <ImageOff class="h-6 w-6" />
            <span class="text-[10px]">无封面</span>
          </div>
          <div class="absolute left-2 top-2 flex items-center gap-1">
            <Badge :variant="selectedMedia?.kind === 'animated_gif' ? 'warning' : 'default'">
              <Clapperboard v-if="selectedMedia?.kind === 'animated_gif'" class="h-3 w-3" />
              <Film v-else class="h-3 w-3" />
              {{ mediaKindLabel }}
            </Badge>
            <Badge v-if="selectedMediaIndex >= 0 && result.media.length > 1" variant="outline">
              #{{ selectedMediaIndex + 1 }}
            </Badge>
          </div>
        </div>

        <div class="flex min-w-0 flex-col gap-2">
          <div class="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-muted-foreground">
            <span class="inline-flex items-center gap-1">
              <Tv class="h-3 w-3" />
              {{
                formatResolution(
                  selectedVariant?.width ?? selectedMedia?.width,
                  selectedVariant?.height ?? selectedMedia?.height
                )
              }}
            </span>
            <span
              v-if="selectedMedia?.durationSeconds"
              class="inline-flex items-center gap-1"
            >
              <Timer class="h-3 w-3" />
              {{ formatDuration(selectedMedia.durationSeconds) }}
            </span>
            <span v-if="selectedMedia?.kind === 'animated_gif'" class="text-muted-foreground/75">
              无音轨
            </span>
          </div>

          <div
            v-if="selectedMedia && selectedMedia.variants.length > 0"
            class="flex flex-wrap items-center gap-2"
          >
            <select
              data-testid="twitter-variant-select"
              :value="selectedVariant?.url ?? ''"
              class="h-8 min-w-0 max-w-full rounded-lg border border-input bg-background/70 px-2 text-[11px] outline-none focus:border-primary/50 disabled:cursor-not-allowed disabled:opacity-50"
              :disabled="disabled"
              @change="
                emit(
                  'select-variant',
                  ($event.target as HTMLSelectElement).value
                )
              "
            >
              <option
                v-for="variant in selectedMedia.variants"
                :key="variant.url"
                :value="variant.url"
              >
                {{ variantLabel(variant) }}
              </option>
            </select>
          </div>

          <div
            v-else-if="selectedMedia?.hlsUrl"
            class="flex flex-wrap items-center gap-2 rounded-lg border border-border/70 bg-background/50 px-2.5 py-2"
          >
            <span class="text-[10px] text-muted-foreground">
              该媒体没有 MP4 直链，可从 HLS 清单解析
            </span>
            <Button
              variant="outline"
              class="h-7 rounded-lg px-2.5 text-[11px]"
              :disabled="disabled"
              @click="emit('open-hls', selectedMedia.hlsUrl as string)"
            >
              按 HLS 解析
            </Button>
          </div>

          <p v-else class="text-[11px] text-muted-foreground">
            该媒体没有可用的 MP4 变体
          </p>

          <div
            v-if="localMediaUrl"
            class="mt-1 overflow-hidden rounded-xl border border-border/70 bg-black/85"
          >
            <video
              :src="localMediaUrl"
              class="max-h-[240px] w-full"
              controls
              autoplay
            />
          </div>
        </div>
      </div>
    </div>
  </section>
</template>

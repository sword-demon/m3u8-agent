<script setup lang="ts">
import { useVirtualizer } from '@tanstack/vue-virtual'
import {
  AlertTriangle,
  Check,
  Clock3,
  Copy,
  KeyRound,
  ListFilter,
  Loader2,
  Search
} from 'lucide-vue-next'
import {
  computed,
  nextTick,
  ref,
  watch
} from 'vue'
import type {
  DownloadSegmentState,
  ListDensity,
  SegmentInfo
} from '@shared/types'
import { copyText } from '@/lib/clipboard'
import {
  formatBytes,
  formatDuration,
  shortUrl
} from '@/lib/format'
import Badge from './ui/Badge.vue'
import Input from './ui/Input.vue'

const props = defineProps<{
  segments: SegmentInfo[]
  progress: Record<number, DownloadSegmentState>
  density: ListDensity
}>()

type Filter = 'all' | 'pending' | 'done' | 'failed'

const search = ref('')
const filter = ref<Filter>('all')
const selectedIndex = ref<number | null>(null)
const scrollRef = ref<HTMLElement | null>(null)

const filteredSegments = computed(() => {
  const query = search.value.trim().toLowerCase()
  return props.segments.filter((segment) => {
    const status = props.progress[segment.index]?.status
    if (filter.value === 'pending' && status && status !== 'pending') {
      return false
    }
    if (filter.value === 'done' && status !== 'done') {
      return false
    }
    if (filter.value === 'failed' && status !== 'failed') {
      return false
    }
    if (!query) {
      return true
    }
    return [
      String(segment.index + 1),
      segment.title,
      segment.url,
      segment.keyUri,
      segment.ivHex
    ]
      .filter(Boolean)
      .some((value) => String(value).toLowerCase().includes(query))
  })
})

const virtualizer = useVirtualizer(
  computed(() => ({
    count: filteredSegments.value.length,
    getScrollElement: () => scrollRef.value,
    estimateSize: () => (props.density === 'compact' ? 40 : 52),
    overscan: 14
  }))
)

const virtualRows = computed(() => virtualizer.value.getVirtualItems())
const totalSize = computed(() => virtualizer.value.getTotalSize())
const selectedSegment = computed(
  () =>
    props.segments.find((segment) => segment.index === selectedIndex.value) ||
    null
)

watch([search, filter], async () => {
  selectedIndex.value = null
  await nextTick()
  scrollRef.value?.scrollTo({ top: 0 })
})

watch(
  () => props.density,
  async () => {
    await nextTick()
    virtualizer.value.measure()
  }
)

function segmentAt(index: number): SegmentInfo | undefined {
  return filteredSegments.value[index]
}

function statusFor(index: number): {
  label: string
  tone: 'outline' | 'default' | 'success' | 'destructive'
  icon: typeof Clock3
} {
  const state = props.progress[index]
  if (!state) {
    return { label: '待下载', tone: 'outline', icon: Clock3 }
  }
  if (state.status === 'downloading') {
    return { label: '下载中', tone: 'default', icon: Loader2 }
  }
  if (state.status === 'done') {
    return { label: '已下载', tone: 'success', icon: Check }
  }
  if (state.status === 'failed') {
    return { label: '失败', tone: 'destructive', icon: AlertTriangle }
  }
  return { label: '待下载', tone: 'outline', icon: Clock3 }
}

function rangeLabel(segment: SegmentInfo): string {
  if (!segment.byteRange) {
    return '完整资源'
  }
  return `${segment.byteRange.offset} + ${segment.byteRange.length}`
}
</script>

<template>
  <div class="overflow-hidden rounded-2xl border border-border/80 bg-card/80 shadow-sm">
    <div class="flex flex-col gap-2 border-b border-border/70 p-3 sm:flex-row sm:items-center">
      <div class="flex min-w-0 flex-1 items-center gap-2 rounded-lg border border-border/70 bg-background/60 px-2.5">
        <Search class="h-3.5 w-3.5 text-muted-foreground" />
        <input
          v-model="search"
          class="h-8 min-w-0 flex-1 bg-transparent text-xs outline-none placeholder:text-muted-foreground/65"
          placeholder="搜索切片序号、URL、Key URI 或 IV"
        />
      </div>
      <div class="flex items-center gap-2">
        <div class="relative">
          <ListFilter class="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
          <select
            v-model="filter"
            class="h-8 appearance-none rounded-lg border border-border/70 bg-background/60 pl-8 pr-7 text-[11px] outline-none focus:border-primary/50"
          >
            <option value="all">全部状态</option>
            <option value="pending">待下载</option>
            <option value="done">已下载</option>
            <option value="failed">失败</option>
          </select>
        </div>
        <Badge variant="outline">{{ filteredSegments.length }} / {{ segments.length }}</Badge>
      </div>
    </div>

    <div
      class="grid grid-cols-[52px_70px_minmax(0,1fr)_92px] items-center border-b border-border/70 bg-secondary/35 px-3 py-2 text-[10px] font-medium uppercase tracking-wider text-muted-foreground xl:grid-cols-[52px_70px_minmax(0,1fr)_210px_92px]"
    >
      <span>#</span>
      <span>时长</span>
      <span>切片 / URL</span>
      <span class="hidden xl:block">Key / IV</span>
      <span class="text-right">状态</span>
    </div>

    <div
      ref="scrollRef"
      class="h-[min(48vh,520px)] overflow-auto overscroll-contain"
    >
      <div
        class="relative w-full"
        :style="{ height: `${totalSize}px` }"
      >
        <button
          v-for="row in virtualRows"
          :key="String(row.key)"
          class="absolute left-0 top-0 grid w-full grid-cols-[52px_70px_minmax(0,1fr)_92px] items-center border-b border-border/50 px-3 text-left transition-colors hover:bg-accent/35 xl:grid-cols-[52px_70px_minmax(0,1fr)_210px_92px]"
          :class="{
            'bg-primary/[0.055]': selectedSegment?.index === segmentAt(row.index)?.index
          }"
          :style="{
            height: `${row.size}px`,
            transform: `translateY(${row.start}px)`
          }"
          @click="selectedIndex = segmentAt(row.index)?.index ?? null"
        >
          <span class="font-mono text-[10px] tabular-nums text-muted-foreground">
            {{ String((segmentAt(row.index)?.index ?? 0) + 1).padStart(3, '0') }}
          </span>
          <span class="flex items-center gap-1 text-[11px] tabular-nums text-muted-foreground">
            <Clock3 class="h-3 w-3" />
            {{ formatDuration(segmentAt(row.index)?.duration ?? 0) }}
          </span>
          <span class="min-w-0 pr-3">
            <span class="flex items-center gap-1.5">
              <span class="truncate text-[11px] font-medium">
                {{ segmentAt(row.index)?.title || `Segment ${(segmentAt(row.index)?.index ?? 0) + 1}` }}
              </span>
              <Badge
                v-if="segmentAt(row.index)?.discontinuity"
                variant="warning"
                class="px-1.5 py-0 text-[9px]"
              >
                DISC
              </Badge>
              <Badge
                v-if="segmentAt(row.index)?.map"
                variant="outline"
                class="px-1.5 py-0 text-[9px]"
              >
                MAP
              </Badge>
            </span>
            <span class="mt-0.5 block truncate font-mono text-[9px] text-muted-foreground">
              {{ shortUrl(segmentAt(row.index)?.url ?? '', 88) }}
            </span>
          </span>
          <span class="hidden min-w-0 pr-3 xl:block">
            <span
              v-if="segmentAt(row.index)?.keyId"
              class="flex items-center gap-1.5 text-[10px]"
            >
              <KeyRound class="h-3 w-3 shrink-0 text-primary" />
              <span class="truncate font-mono">
                {{ segmentAt(row.index)?.ivHex?.slice(0, 12) || '无 IV' }}…
              </span>
            </span>
            <span v-else class="text-[10px] text-muted-foreground">明文</span>
          </span>
          <span class="flex justify-end">
            <Badge
              :variant="statusFor(segmentAt(row.index)?.index ?? -1).tone"
              class="gap-1 whitespace-nowrap px-2 py-0.5 text-[9px]"
            >
              <component
                :is="statusFor(segmentAt(row.index)?.index ?? -1).icon"
                class="h-2.5 w-2.5"
                :class="{
                  'animate-spin':
                    statusFor(segmentAt(row.index)?.index ?? -1).label ===
                    '下载中'
                }"
              />
              {{ statusFor(segmentAt(row.index)?.index ?? -1).label }}
            </Badge>
          </span>
        </button>
      </div>
    </div>

    <div
      v-if="selectedSegment"
      class="border-t border-border/70 bg-background/45 p-3.5"
    >
      <div class="flex items-start justify-between gap-3">
        <div class="min-w-0">
          <p class="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
            Segment {{ String(selectedSegment.index + 1).padStart(3, '0') }}
          </p>
          <p class="mt-1 break-all font-mono text-[10px] leading-4">
            {{ selectedSegment.url }}
          </p>
        </div>
        <button
          class="rounded-md p-1.5 text-muted-foreground transition hover:bg-secondary hover:text-foreground"
          title="复制切片 URL"
          @click="copyText(selectedSegment.url, '切片 URL 已复制')"
        >
          <Copy class="h-3.5 w-3.5" />
        </button>
      </div>
      <div class="mt-3 grid gap-2 text-[10px] sm:grid-cols-2 lg:grid-cols-4">
        <div class="rounded-lg border border-border/60 bg-card/60 px-2.5 py-2">
          <p class="text-muted-foreground">Media Sequence</p>
          <p class="mt-1 font-mono">{{ selectedSegment.sequence }}</p>
        </div>
        <div class="rounded-lg border border-border/60 bg-card/60 px-2.5 py-2">
          <p class="text-muted-foreground">Byte Range</p>
          <p class="mt-1 font-mono">{{ rangeLabel(selectedSegment) }}</p>
        </div>
        <div class="rounded-lg border border-border/60 bg-card/60 px-2.5 py-2">
          <p class="text-muted-foreground">Effective IV</p>
          <p class="mt-1 truncate font-mono" :title="selectedSegment.ivHex">
            {{ selectedSegment.ivHex || '—' }}
          </p>
        </div>
        <div class="rounded-lg border border-border/60 bg-card/60 px-2.5 py-2">
          <p class="text-muted-foreground">Key URI</p>
          <p class="mt-1 truncate font-mono" :title="selectedSegment.keyUri">
            {{ selectedSegment.keyUri || '明文切片' }}
          </p>
        </div>
      </div>
      <div
        v-if="selectedSegment.map"
        class="mt-2 rounded-lg border border-border/60 bg-card/60 px-2.5 py-2 text-[10px]"
      >
        <span class="text-muted-foreground">Initialization Section</span>
        <span class="ml-2 break-all font-mono">{{ selectedSegment.map.url }}</span>
      </div>
      <div
        v-if="props.progress[selectedSegment.index]?.error"
        class="mt-2 rounded-lg border border-destructive/25 bg-destructive/5 px-2.5 py-2 text-[10px] text-destructive"
      >
        {{ props.progress[selectedSegment.index]?.error }}
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import {
  Activity,
  Layers3,
  Settings2,
  ShieldCheck,
  Terminal
} from 'lucide-vue-next'
import type { FfmpegStatus } from '@shared/types'
import Badge from './ui/Badge.vue'
import Button from './ui/Button.vue'

defineProps<{
  version: string
  ffmpeg: FfmpegStatus | null
}>()

defineEmits<{
  (event: 'open-settings'): void
}>()

// macOS 的隐藏式标题栏要留出 traffic lights 的位置；Windows 用原生标题栏，无需留白。
const isMac = window.api.platform === 'darwin'
</script>

<template>
  <header
    class="drag-region relative z-20 flex h-16 w-full min-w-0 shrink-0 items-center justify-between border-b border-border/70 bg-background/75 pr-5 backdrop-blur-xl"
    :class="isMac ? 'pl-[88px]' : 'pl-5'"
  >
    <div class="flex min-w-0 items-center gap-3">
      <div
        class="flex h-9 w-9 items-center justify-center rounded-xl border border-primary/25 bg-primary/10 text-primary shadow-sm"
      >
        <Layers3 class="h-[18px] w-[18px]" />
      </div>
      <div class="min-w-0">
        <div class="flex items-center gap-2">
          <h1 class="truncate text-sm font-semibold tracking-tight">
            M3U8 Agent
          </h1>
          <Badge variant="outline" class="hidden sm:inline-flex">
            LOCAL · v{{ version || '0.1.0' }}
          </Badge>
        </div>
        <p class="truncate text-[10px] uppercase tracking-[0.22em] text-muted-foreground">
          HLS inspector · player · exporter
        </p>
      </div>
    </div>

    <div class="no-drag flex shrink-0 items-center gap-2">
      <Badge variant="success" class="hidden md:inline-flex">
        <ShieldCheck class="h-3 w-3" />
        本地处理
      </Badge>
      <Badge
        :variant="ffmpeg?.available ? 'success' : 'warning'"
        class="hidden lg:inline-flex"
        :title="ffmpeg?.path"
      >
        <Terminal class="h-3 w-3" />
        {{ ffmpeg?.available ? 'FFMPEG READY' : 'FFMPEG MISSING' }}
      </Badge>
      <Badge variant="outline" class="hidden xl:inline-flex">
        <Activity class="h-3 w-3" />
        VOD · AES-128
      </Badge>
      <Button
        variant="ghost"
        size="icon"
        class="h-9 w-9 rounded-xl"
        aria-label="设置"
        @click="$emit('open-settings')"
      >
        <Settings2 class="h-4 w-4" />
      </Button>
    </div>
  </header>
</template>

<script setup lang="ts">
import {
  CheckCircle2,
  MonitorCog,
  RefreshCw,
  Terminal,
  TriangleAlert
} from 'lucide-vue-next'
import { reactive, watch } from 'vue'
import type {
  AppSettings,
  FfmpegStatus,
  ListDensity,
  NetworkMode,
  ThemePreference
} from '@shared/types'
import { CONCURRENCY_OPTIONS } from '@shared/settings'
import Badge from './ui/Badge.vue'
import Button from './ui/Button.vue'
import Label from './ui/Label.vue'
import Modal from './ui/Modal.vue'

const props = defineProps<{
  open: boolean
  settings: AppSettings
  ffmpeg: FfmpegStatus | null
}>()

const emit = defineEmits<{
  (event: 'update:open', value: boolean): void
  (event: 'save', patch: Partial<AppSettings>): void
  (event: 'reset'): void
}>()

const draft = reactive<{
  theme: ThemePreference
  networkMode: NetworkMode
  concurrency: number
  listDensity: ListDensity
}>({
  theme: 'system',
  networkMode: 'system',
  concurrency: 8,
  listDensity: 'comfortable'
})

watch(
  () => props.open,
  (open) => {
    if (!open) {
      return
    }
    draft.theme = props.settings.theme
    draft.networkMode = props.settings.networkMode
    draft.concurrency = props.settings.concurrency
    draft.listDensity = props.settings.listDensity
  },
  { immediate: true }
)

function save(): void {
  emit('save', {
    theme: draft.theme,
    networkMode: draft.networkMode,
    concurrency: draft.concurrency,
    listDensity: draft.listDensity
  })
  emit('update:open', false)
}
</script>

<template>
  <Modal
    :open="open"
    title="设置"
    description="只保存非敏感偏好；URL、请求头、密钥和任务历史不会落盘。"
    @update:open="$emit('update:open', $event)"
  >
    <div class="space-y-5">
      <div class="grid gap-3 sm:grid-cols-2">
        <div>
          <Label>主题</Label>
          <select
            v-model="draft.theme"
            class="mt-1.5 h-9 w-full rounded-lg border border-input bg-background/70 px-2.5 text-xs outline-none focus:border-primary/50"
          >
            <option value="system">跟随系统</option>
            <option value="light">浅色</option>
            <option value="dark">深色</option>
          </select>
        </div>
        <div>
          <Label>默认并发</Label>
          <select
            v-model.number="draft.concurrency"
            class="mt-1.5 h-9 w-full rounded-lg border border-input bg-background/70 px-2.5 text-xs outline-none focus:border-primary/50"
          >
            <option v-for="item in CONCURRENCY_OPTIONS" :key="item" :value="item">
              {{ item }} 路
            </option>
          </select>
        </div>
        <div>
          <Label>网络模式</Label>
          <select
            v-model="draft.networkMode"
            data-testid="network-mode-select"
            class="mt-1.5 h-9 w-full rounded-lg border border-input bg-background/70 px-2.5 text-xs outline-none focus:border-primary/50"
          >
            <option value="system">系统代理</option>
            <option value="direct">直连</option>
          </select>
          <p class="mt-1 text-[9px] text-muted-foreground">
            直连会跳过系统代理（macOS / Windows），适合代理拖慢 CDN 的场景。
          </p>
        </div>
        <div>
          <Label>切片表密度</Label>
          <select
            v-model="draft.listDensity"
            class="mt-1.5 h-9 w-full rounded-lg border border-input bg-background/70 px-2.5 text-xs outline-none focus:border-primary/50"
          >
            <option value="comfortable">舒适</option>
            <option value="compact">紧凑</option>
          </select>
        </div>
        <div>
          <Label>保存目录</Label>
          <div
            class="mt-1.5 flex h-9 items-center truncate rounded-lg border border-input bg-background/45 px-2.5 font-mono text-[10px] text-muted-foreground"
            :title="settings.outputDir || '系统下载目录'"
          >
            {{ settings.outputDir || '系统下载目录（未设置 outputDir 时）' }}
          </div>
        </div>
      </div>

      <div class="rounded-xl border border-border/70 bg-background/45 p-3.5">
        <div class="flex items-center justify-between gap-2">
          <div class="flex items-center gap-2">
            <Terminal class="h-4 w-4 text-primary" />
            <div>
              <p class="text-xs font-semibold">ffmpeg</p>
              <p class="mt-0.5 max-w-[320px] truncate font-mono text-[9px] text-muted-foreground">
                {{ ffmpeg?.path || '检测中…' }}
              </p>
            </div>
          </div>
          <Badge :variant="ffmpeg?.available ? 'success' : 'destructive'">
            <CheckCircle2 v-if="ffmpeg?.available" class="h-3 w-3" />
            <TriangleAlert v-else class="h-3 w-3" />
            {{ ffmpeg?.available ? '可用' : '不可用' }}
          </Badge>
        </div>
        <p class="mt-2 break-all font-mono text-[9px] leading-4 text-muted-foreground">
          {{ ffmpeg?.version || ffmpeg?.error || '等待检测' }}
        </p>
      </div>

      <div class="rounded-xl border border-primary/10 bg-primary/5 p-3">
        <div class="flex items-start gap-2">
          <MonitorCog class="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" />
          <p class="text-[10px] leading-5 text-muted-foreground">
            当前支持 macOS arm64 与 Windows x64；支持多任务并发，无后台下载和跨重启续传。
            设置文件位于 Electron 的 userData 目录。
          </p>
        </div>
      </div>

      <div class="flex items-center justify-between border-t border-border/70 pt-4">
        <Button variant="ghost" size="sm" @click="$emit('reset')">
          <RefreshCw class="h-3.5 w-3.5" />
          恢复默认
        </Button>
        <div class="flex gap-2">
          <Button
            variant="outline"
            size="sm"
            @click="$emit('update:open', false)"
          >
            取消
          </Button>
          <Button size="sm" @click="save">保存设置</Button>
        </div>
      </div>
    </div>
  </Modal>
</template>

<script setup lang="ts">
import { Film, ListVideo, Trash2 } from 'lucide-vue-next'
import {
  TASK_TERMINAL_STATUSES,
  TASKS_STATUS_LABELS,
  type TaskSnapshot,
  type TaskStatus
} from '@shared/tasks'
import {
  formatBytes,
  formatPercent,
  formatSpeed,
  shortUrl
} from '@/lib/format'
import Badge from './ui/Badge.vue'
import Button from './ui/Button.vue'
import Progress from './ui/Progress.vue'

defineProps<{
  tasks: TaskSnapshot[]
  selectedTaskId: string | null
}>()

const emit = defineEmits<{
  (event: 'select', taskId: string): void
  (event: 'remove', taskId: string): void
}>()

function badgeVariant(status: TaskStatus) {
  switch (status) {
    case 'completed':
      return 'success' as const
    case 'failed':
      return 'destructive' as const
    case 'paused':
      return 'warning' as const
    case 'cancelled':
      return 'outline' as const
    default:
      return 'default' as const
  }
}

function isTerminal(task: TaskSnapshot): boolean {
  return TASK_TERMINAL_STATUSES.includes(task.status)
}

function isIndeterminate(task: TaskSnapshot): boolean {
  return task.status === 'inspecting' || task.status === 'preparing'
}

function progressValue(task: TaskSnapshot): number {
  if (!Number.isFinite(task.percent)) {
    return 0
  }
  return Math.min(100, Math.max(0, task.percent))
}

function metaLine(task: TaskSnapshot): string {
  if (task.status === 'downloading' || task.status === 'paused') {
    const speed = formatSpeed(task.speedBytesPerSecond ?? 0)
    return `${formatPercent(task.percent)} · ${speed}`
  }
  if (isIndeterminate(task)) {
    return TASKS_STATUS_LABELS[task.status]
  }
  return `${formatPercent(task.percent)} · ${formatBytes(task.bytesDownloaded)}`
}

function errorSummary(task: TaskSnapshot): string | undefined {
  if (task.status === 'failed') {
    return task.error || task.message
  }
  if (task.status === 'cancelled') {
    return task.message
  }
  return undefined
}

function kindLabel(task: TaskSnapshot): string {
  return task.kind === 'tweet' ? '推文' : 'HLS'
}

function select(task: TaskSnapshot): void {
  emit('select', task.taskId)
}

function remove(task: TaskSnapshot): void {
  emit('remove', task.taskId)
}
</script>

<template>
  <aside
    data-testid="task-list"
    class="flex min-h-0 flex-col overflow-hidden rounded-2xl border border-border/70 bg-card/70 shadow-sm"
  >
    <div
      class="flex shrink-0 items-center justify-between border-b border-border/60 px-3.5 py-3"
    >
      <div class="flex items-center gap-2">
        <ListVideo class="h-4 w-4 text-primary" />
        <h2 class="text-xs font-semibold tracking-wide">任务列表</h2>
      </div>
      <Badge variant="outline">{{ tasks.length }}</Badge>
    </div>

    <ul class="min-h-0 flex-1 space-y-2 overflow-y-auto p-2.5">
      <li
        v-for="task in tasks"
        :key="task.taskId"
        class="rounded-xl border p-2.5 transition-colors"
        :class="
          task.taskId === selectedTaskId
            ? 'border-primary/50 bg-primary/8'
            : 'border-border/60 bg-background/40 hover:border-border'
        "
      >
        <div class="flex items-start gap-2">
          <button
            type="button"
            data-testid="task-item"
            :data-task-id="task.taskId"
            :data-status="task.status"
            class="min-w-0 flex-1 text-left focus-visible:outline-none"
            @click="select(task)"
          >
            <div class="flex flex-wrap items-center gap-1.5">
              <Badge :variant="task.kind === 'tweet' ? 'secondary' : 'default'">
                <Film class="h-3 w-3" />
                {{ kindLabel(task) }}
              </Badge>
              <Badge :variant="badgeVariant(task.status)">
                {{ TASKS_STATUS_LABELS[task.status] }}
              </Badge>
            </div>
            <p
              class="mt-1.5 truncate font-mono text-[11px] text-foreground/90"
              :title="task.sourceUrl"
            >
              {{ shortUrl(task.sourceUrl, 48) }}
            </p>
            <div class="mt-2">
              <div
                v-if="isIndeterminate(task)"
                class="h-2 w-full overflow-hidden rounded-full bg-secondary"
              >
                <div
                  class="h-full w-1/3 animate-pulse rounded-full bg-primary/60"
                />
              </div>
              <Progress v-else :model-value="progressValue(task)" />
              <div
                class="mt-1.5 flex items-center justify-between gap-2 text-[10px] text-muted-foreground"
              >
                <span class="truncate">{{ metaLine(task) }}</span>
                <span
                  v-if="task.totalSegments !== undefined"
                  class="shrink-0 truncate"
                >
                  切片 {{ task.completedSegments ?? 0 }}/{{ task.totalSegments }}
                </span>
              </div>
            </div>
            <p
              v-if="errorSummary(task)"
              class="mt-1.5 line-clamp-2 text-[10px] leading-4 text-destructive"
              :title="errorSummary(task)"
            >
              {{ errorSummary(task) }}
            </p>
          </button>
          <Button
            v-if="isTerminal(task)"
            size="icon"
            variant="ghost"
            class="h-8 w-8 shrink-0"
            data-testid="task-remove"
            title="移除任务"
            @click="remove(task)"
          >
            <Trash2 class="h-3.5 w-3.5" />
          </Button>
        </div>
      </li>
    </ul>
  </aside>
</template>

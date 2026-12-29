<script setup lang="ts">
import {
  FolderOpen,
  Pause,
  Play,
  RotateCcw,
  Trash2,
  X,
  FilePlay
} from 'lucide-vue-next'
import {
  TASK_KIND_LABELS,
  TASK_TERMINAL_STATUSES,
  TASKS_STATUS_LABELS,
  type TaskSnapshot,
  type TaskStatus
} from '@shared/tasks'
import {
  formatBytes,
  formatPercent,
  formatSpeed
} from '@/lib/format'
import Badge from './ui/Badge.vue'
import Button from './ui/Button.vue'
import Progress from './ui/Progress.vue'

defineProps<{
  snapshot: TaskSnapshot
}>()

const emit = defineEmits<{
  (event: 'pause'): void
  (event: 'resume'): void
  (event: 'cancel'): void
  (event: 'retry'): void
  (event: 'remove'): void
  (event: 'open'): void
  (event: 'open-dir'): void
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

function isTerminal(status: TaskStatus): boolean {
  return TASK_TERMINAL_STATUSES.includes(status)
}

function isIndeterminate(status: TaskStatus): boolean {
  return status === 'inspecting' || status === 'preparing'
}

function progressValue(snapshot: TaskSnapshot): number {
  if (!Number.isFinite(snapshot.percent)) {
    return 0
  }
  return Math.min(100, Math.max(0, snapshot.percent))
}

function showSpeed(snapshot: TaskSnapshot): boolean {
  return (
    snapshot.status === 'downloading' &&
    typeof snapshot.speedBytesPerSecond === 'number' &&
    snapshot.speedBytesPerSecond > 0
  )
}
</script>

<template>
  <section
    data-testid="task-progress"
    :data-status="snapshot.status"
    class="rounded-2xl border border-border/70 bg-card/80 p-4 shadow-sm"
  >
    <div class="flex flex-wrap items-start justify-between gap-3">
      <div class="min-w-0 flex-1">
        <div class="flex flex-wrap items-center gap-1.5">
          <Badge :variant="badgeVariant(snapshot.status)">
            {{ TASKS_STATUS_LABELS[snapshot.status] }}
          </Badge>
          <Badge variant="outline">
            {{ TASK_KIND_LABELS[snapshot.kind] }}
          </Badge>
        </div>
        <p class="mt-2 text-sm font-medium">{{ snapshot.message }}</p>
        <p
          class="mt-1 break-all font-mono text-[11px] text-muted-foreground"
          :title="snapshot.sourceUrl"
        >
          {{ snapshot.sourceUrl }}
        </p>
      </div>

      <div class="flex flex-wrap items-center gap-2">
        <Button
          v-if="snapshot.canPause"
          size="sm"
          variant="outline"
          data-testid="task-pause"
          @click="emit('pause')"
        >
          <Pause class="h-3.5 w-3.5" />
          暂停
        </Button>
        <Button
          v-if="snapshot.canResume"
          size="sm"
          data-testid="task-resume"
          @click="emit('resume')"
        >
          <Play class="h-3.5 w-3.5" />
          继续
        </Button>
        <Button
          v-if="snapshot.canRetry"
          size="sm"
          variant="outline"
          data-testid="task-retry"
          @click="emit('retry')"
        >
          <RotateCcw class="h-3.5 w-3.5" />
          重试
        </Button>
        <Button
          v-if="snapshot.canCancel"
          size="sm"
          variant="ghost"
          data-testid="task-cancel"
          @click="emit('cancel')"
        >
          <X class="h-3.5 w-3.5" />
          取消
        </Button>
        <Button
          v-if="isTerminal(snapshot.status)"
          size="sm"
          variant="ghost"
          data-testid="task-remove"
          @click="emit('remove')"
        >
          <Trash2 class="h-3.5 w-3.5" />
          移除
        </Button>
      </div>
    </div>

    <div class="mt-3">
      <div
        v-if="isIndeterminate(snapshot.status)"
        class="h-2 w-full overflow-hidden rounded-full bg-secondary"
      >
        <div class="h-full w-1/3 animate-pulse rounded-full bg-primary/60" />
      </div>
      <Progress v-else :model-value="progressValue(snapshot)" />

      <div
        class="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-muted-foreground"
      >
        <span class="font-medium text-foreground">
          {{ formatPercent(snapshot.percent) }}
        </span>
        <span>
          已下载 {{ formatBytes(snapshot.bytesDownloaded) }}
          <template v-if="snapshot.totalBytes">
            / {{ formatBytes(snapshot.totalBytes) }}
          </template>
        </span>
        <span v-if="showSpeed(snapshot)">
          速度 {{ formatSpeed(snapshot.speedBytesPerSecond ?? 0) }}
        </span>
        <span v-if="snapshot.totalSegments !== undefined">
          切片 {{ snapshot.completedSegments ?? 0 }}/{{ snapshot.totalSegments }}
          <template v-if="snapshot.failedSegments">
            · 失败 {{ snapshot.failedSegments }}
          </template>
        </span>
      </div>
    </div>

    <p
      v-if="snapshot.error"
      class="mt-3 rounded-lg bg-destructive/10 px-3 py-2 text-xs leading-5 text-destructive"
    >
      {{ snapshot.error }}
    </p>

    <div
      v-if="snapshot.outputPath"
      class="mt-3 flex flex-wrap items-center gap-2 rounded-lg border border-border/60 bg-background/45 px-3 py-2"
    >
      <FilePlay class="h-3.5 w-3.5 shrink-0 text-primary" />
      <span
        class="min-w-0 flex-1 truncate font-mono text-[11px] text-muted-foreground"
        :title="snapshot.outputPath"
      >
        {{ snapshot.outputPath }}
      </span>
      <template v-if="snapshot.status === 'completed'">
        <Button
          size="sm"
          variant="outline"
          data-testid="task-open"
          @click="emit('open')"
        >
          <FilePlay class="h-3.5 w-3.5" />
          打开文件
        </Button>
        <Button
          size="sm"
          variant="ghost"
          data-testid="task-open-dir"
          @click="emit('open-dir')"
        >
          <FolderOpen class="h-3.5 w-3.5" />
          打开目录
        </Button>
      </template>
    </div>
  </section>
</template>

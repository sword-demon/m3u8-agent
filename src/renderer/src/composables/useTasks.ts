import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import type { DownloadSegmentState, HeaderInput, NetworkMode } from '@shared/types'
import { parseChannelsShare, type ChannelsResolver } from '@shared/channels'
import { isDouyinLink } from '@shared/douyin'
import { isTwitterStatusUrl } from '@shared/twitter'
import type { TwitterResolver } from '@shared/twitter'
import type {
  SubmitTaskRequest,
  TaskEvent,
  TaskResult,
  TaskSnapshot
} from '@shared/tasks'
import { pushToast } from '@/composables/useToast'
import {
  applyTaskEvent,
  cacheTaskResult,
  createTaskUiState,
  mergeTaskSnapshots,
  removeTask as removeTaskFromState,
  selectTask as selectTaskInState,
  upsertTask,
  type TaskUiState
} from '@/lib/task-state'

function cleanError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error ?? '')
  return (
    message
      .replace(/^Error invoking remote method '[^']+':\s*/, '')
      .replace(/^\w*Error:\s*/, '') || '未知错误'
  )
}

export function useTasks() {
  const state = ref<TaskUiState>(createTaskUiState())
  const notified = new Set<string>()
  const pendingResults = new Set<string>()
  let removeListener: (() => void) | null = null
  let disposed = false

  const tasks = computed(() => state.value.tasks)

  const selectedTaskId = computed(() => state.value.selectedTaskId)

  const selectedTask = computed<TaskSnapshot | null>(() => {
    const taskId = state.value.selectedTaskId
    if (!taskId) {
      return null
    }
    return state.value.tasks.find((task) => task.taskId === taskId) ?? null
  })

  const selectedResult = computed<TaskResult | undefined>(() => {
    const taskId = state.value.selectedTaskId
    return taskId ? state.value.results[taskId] : undefined
  })

  const selectedSegments = computed<Record<number, DownloadSegmentState>>(
    () => {
      const taskId = state.value.selectedTaskId
      if (!taskId) {
        return {}
      }
      return state.value.segments[taskId] ?? {}
    }
  )

  function notifyTerminal(snapshot: TaskSnapshot): void {
    if (snapshot.status !== 'completed' && snapshot.status !== 'failed') {
      return
    }
    const key = `${snapshot.taskId}:${snapshot.status}`
    if (notified.has(key)) {
      return
    }
    notified.add(key)
    if (snapshot.status === 'completed') {
      pushToast('任务完成', {
        description: snapshot.outputPath ?? snapshot.sourceUrl,
        variant: 'success'
      })
      return
    }
    pushToast('任务失败', {
      description: snapshot.error ?? snapshot.message,
      variant: 'destructive'
    })
  }

  function applyEvent(event: TaskEvent): void {
    state.value = applyTaskEvent(state.value, event)
    if (event.type === 'snapshot') {
      notifyTerminal(event.snapshot)
    }
    if (event.type === 'removed') {
      pendingResults.delete(event.taskId)
    }
  }

  async function refreshResult(taskId: string): Promise<void> {
    if (pendingResults.has(taskId)) {
      return
    }
    pendingResults.add(taskId)
    try {
      const result = await window.api.getTaskResult(taskId)
      if (disposed) {
        return
      }
      state.value = cacheTaskResult(state.value, taskId, result)
    } catch (error) {
      pushToast('无法加载任务结果', {
        description: cleanError(error),
        variant: 'destructive'
      })
    } finally {
      pendingResults.delete(taskId)
    }
  }

  async function submit(
    url: string,
    headers: HeaderInput,
    networkMode: NetworkMode,
    resolver?: ChannelsResolver | TwitterResolver
  ): Promise<TaskSnapshot | null> {
    const value = url.trim()
    if (!value) {
      pushToast('请输入链接', { variant: 'destructive' })
      return null
    }
    const kind = isTwitterStatusUrl(value)
      ? 'tweet'
      : parseChannelsShare(value)
        ? 'channels'
        : isDouyinLink(value) ? 'douyin' : 'hls'
    const request: SubmitTaskRequest = { kind, url: value, networkMode }
    if (kind === 'hls') {
      request.headers = { ...headers }
    } else if (kind === 'channels') {
      request.channelsResolver = resolver as ChannelsResolver | undefined
    } else if (kind === 'tweet') {
      request.twitterResolver = resolver as TwitterResolver | undefined
    }
    try {
      const snapshot = await window.api.submitTask(request)
      if (disposed) {
        return snapshot
      }
      state.value = upsertTask(state.value, snapshot)
      state.value = selectTaskInState(state.value, snapshot.taskId)
      notifyTerminal(snapshot)
      return snapshot
    } catch (error) {
      pushToast(
        kind === 'tweet'
          ? '无法创建推文任务'
          : kind === 'douyin' ? '无法创建抖音任务' : '无法创建下载任务',
        {
        description: cleanError(error),
        variant: 'destructive'
      })
      return null
    }
  }

  function select(taskId: string | null): void {
    state.value = selectTaskInState(state.value, taskId)
  }

  async function pause(taskId: string): Promise<void> {
    try {
      const snapshot = await window.api.pauseTask(taskId)
      state.value = upsertTask(state.value, snapshot)
    } catch (error) {
      pushToast('无法暂停任务', {
        description: cleanError(error),
        variant: 'destructive'
      })
    }
  }

  async function resume(taskId: string): Promise<void> {
    try {
      const snapshot = await window.api.resumeTask(taskId)
      state.value = upsertTask(state.value, snapshot)
    } catch (error) {
      pushToast('无法继续任务', {
        description: cleanError(error),
        variant: 'destructive'
      })
    }
  }

  async function cancel(taskId: string): Promise<void> {
    try {
      const snapshot = await window.api.cancelTask(taskId)
      state.value = upsertTask(state.value, snapshot)
    } catch (error) {
      pushToast('无法取消任务', {
        description: cleanError(error),
        variant: 'destructive'
      })
    }
  }

  async function retry(taskId: string): Promise<void> {
    try {
      const snapshot = await window.api.retryTask(taskId)
      state.value = upsertTask(state.value, snapshot)
      notifyTerminal(snapshot)
    } catch (error) {
      pushToast('无法重试任务', {
        description: cleanError(error),
        variant: 'destructive'
      })
    }
  }

  async function remove(taskId: string): Promise<void> {
    try {
      await window.api.removeTask(taskId)
      state.value = removeTaskFromState(state.value, taskId)
      pendingResults.delete(taskId)
      for (const key of notified) {
        if (key.startsWith(`${taskId}:`)) {
          notified.delete(key)
        }
      }
    } catch (error) {
      pushToast('无法移除任务', {
        description: cleanError(error),
        variant: 'destructive'
      })
    }
  }

  watch(
    () => {
      const taskId = state.value.selectedTaskId
      if (!taskId) {
        return null
      }
      const task = state.value.tasks.find((item) => item.taskId === taskId)
      if (!task || !task.hasResult) {
        return null
      }
      if (state.value.results[taskId]) {
        return null
      }
      return taskId
    },
    (taskId) => {
      if (taskId) {
        void refreshResult(taskId)
      }
    }
  )

  onMounted(async () => {
    removeListener = window.api.onTaskEvent(applyEvent)
    try {
      const list = await window.api.listTasks()
      if (disposed) {
        return
      }
      state.value = mergeTaskSnapshots(state.value, list)
      if (!state.value.selectedTaskId) {
        const first = state.value.tasks[0]
        if (first) {
          state.value = selectTaskInState(state.value, first.taskId)
        }
      }
    } catch (error) {
      pushToast('无法读取任务列表', {
        description: cleanError(error),
        variant: 'destructive'
      })
    }
  })

  onBeforeUnmount(() => {
    disposed = true
    removeListener?.()
    removeListener = null
  })

  return {
    tasks,
    selectedTaskId,
    selectedTask,
    selectedResult,
    selectedSegments,
    submit,
    select,
    pause,
    resume,
    cancel,
    retry,
    remove
  }
}

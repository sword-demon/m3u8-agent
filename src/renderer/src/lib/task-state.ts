import type { DownloadSegmentState } from '@shared/types'
import type { TaskEvent, TaskResult, TaskSnapshot } from '@shared/tasks'

export interface TaskUiState {
  tasks: TaskSnapshot[]
  selectedTaskId: string | null
  results: Record<string, TaskResult>
  segments: Record<string, Record<number, DownloadSegmentState>>
}

export function createTaskUiState(): TaskUiState {
  return {
    tasks: [],
    selectedTaskId: null,
    results: {},
    segments: {}
  }
}

export function upsertTask(
  state: TaskUiState,
  snapshot: TaskSnapshot
): TaskUiState {
  const index = state.tasks.findIndex(
    (task) => task.taskId === snapshot.taskId
  )
  const tasks =
    index >= 0
      ? state.tasks.map((task, current) =>
          current === index ? snapshot : task
        )
      : [...state.tasks, snapshot]

  const results = snapshot.hasResult
    ? state.results
    : omitKey(state.results, snapshot.taskId)

  return { ...state, tasks, results }
}

export function mergeTaskSnapshots(
  state: TaskUiState,
  snapshots: TaskSnapshot[]
): TaskUiState {
  let tasks = state.tasks
  for (const snapshot of snapshots) {
    const index = tasks.findIndex((task) => task.taskId === snapshot.taskId)
    if (index < 0) {
      tasks = [...tasks, snapshot]
      continue
    }
    const existing = tasks[index]
    if (snapshot.updatedAt < existing.updatedAt) {
      continue
    }
    tasks = tasks.map((task, current) =>
      current === index ? snapshot : task
    )
  }
  if (tasks === state.tasks) {
    return state
  }
  const results = snapshots.reduce(
    (current, snapshot) =>
      snapshot.hasResult ? current : omitKey(current, snapshot.taskId),
    state.results
  )
  return { ...state, tasks, results }
}

export function applySegment(
  state: TaskUiState,
  taskId: string,
  segment: DownloadSegmentState
): TaskUiState {
  const current = state.segments[taskId] ?? {}
  return {
    ...state,
    segments: {
      ...state.segments,
      [taskId]: { ...current, [segment.index]: segment }
    }
  }
}

export function applyTaskEvent(
  state: TaskUiState,
  event: TaskEvent
): TaskUiState {
  switch (event.type) {
    case 'snapshot':
      return upsertTask(state, event.snapshot)
    case 'segment':
      return applySegment(state, event.taskId, event.segment)
    case 'removed':
      return removeTask(state, event.taskId)
  }
}

export function selectTask(
  state: TaskUiState,
  taskId: string | null
): TaskUiState {
  if (
    taskId !== null &&
    !state.tasks.some((task) => task.taskId === taskId)
  ) {
    return state
  }
  if (state.selectedTaskId === taskId) {
    return state
  }
  return { ...state, selectedTaskId: taskId }
}

export function removeTask(
  state: TaskUiState,
  taskId: string
): TaskUiState {
  const index = state.tasks.findIndex((task) => task.taskId === taskId)
  if (index < 0) {
    return state
  }
  const tasks = state.tasks.filter((task) => task.taskId !== taskId)
  let selectedTaskId = state.selectedTaskId
  if (selectedTaskId === taskId) {
    const fallback = tasks[Math.min(index, tasks.length - 1)]
    selectedTaskId = fallback ? fallback.taskId : null
  }
  return {
    tasks,
    selectedTaskId,
    results: omitKey(state.results, taskId),
    segments: omitKey(state.segments, taskId)
  }
}

export function cacheTaskResult(
  state: TaskUiState,
  taskId: string,
  result: TaskResult
): TaskUiState {
  return {
    ...state,
    results: { ...state.results, [taskId]: result }
  }
}

function omitKey<T>(record: Record<string, T>, key: string): Record<string, T> {
  if (!(key in record)) {
    return record
  }
  const next = { ...record }
  delete next[key]
  return next
}

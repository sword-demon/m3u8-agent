import { describe, expect, it } from 'vitest'
import type { DownloadSegmentState } from '@shared/types'
import type { InspectResult } from '@shared/types'
import type { TaskResult, TaskSnapshot } from '@shared/tasks'
import {
  applySegment,
  applyTaskEvent,
  cacheTaskResult,
  createTaskUiState,
  mergeTaskSnapshots,
  removeTask,
  selectTask,
  upsertTask
} from '../src/renderer/src/lib/task-state'

function snapshot(
  taskId: string,
  overrides: Partial<TaskSnapshot> = {}
): TaskSnapshot {
  return {
    taskId,
    kind: 'hls',
    sourceUrl: `https://example.com/${taskId}.m3u8`,
    status: 'inspecting',
    message: '正在解析 m3u8 清单',
    percent: 0,
    bytesDownloaded: 0,
    hasResult: false,
    createdAt: 1_000,
    updatedAt: 1_000,
    canPause: false,
    canResume: false,
    canCancel: true,
    canRetry: false,
    ...overrides
  }
}

function segment(
  index: number,
  status: DownloadSegmentState['status'] = 'done'
): DownloadSegmentState {
  return { scope: 'video', index, status, bytes: 1024 }
}

const fakeResult: TaskResult = {
  kind: 'hls',
  result: { sessionId: 'session-a' } as InspectResult
}

describe('task-state reducer', () => {
  it('appends an inspecting snapshot to an empty state', () => {
    const state = upsertTask(createTaskUiState(), snapshot('a'))

    expect(state.tasks).toHaveLength(1)
    expect(state.tasks[0].taskId).toBe('a')
    expect(state.tasks[0].status).toBe('inspecting')
    expect(state.results).toEqual({})
    expect(state.segments).toEqual({})
  })

  it('updates a task in place and appends new tasks without reordering', () => {
    let state = createTaskUiState()
    state = upsertTask(state, snapshot('a'))
    state = upsertTask(state, snapshot('b'))
    state = upsertTask(
      state,
      snapshot('a', { status: 'downloading', percent: 25, updatedAt: 2_000 })
    )
    state = upsertTask(state, snapshot('c'))

    expect(state.tasks.map((task) => task.taskId)).toEqual(['a', 'b', 'c'])
    expect(state.tasks[0].status).toBe('downloading')
    expect(state.tasks[0].percent).toBe(25)
  })

  it('appends unknown task ids coming from events', () => {
    let state = upsertTask(createTaskUiState(), snapshot('a'))
    state = applyTaskEvent(state, {
      type: 'snapshot',
      taskId: 'late',
      snapshot: snapshot('late', { status: 'downloading', percent: 10 })
    })

    expect(state.tasks.map((task) => task.taskId)).toEqual(['a', 'late'])
  })

  it('routes snapshots and segments to the matching task only', () => {
    let state = createTaskUiState()
    state = upsertTask(state, snapshot('a'))
    state = upsertTask(state, snapshot('b'))

    state = applyTaskEvent(state, {
      type: 'snapshot',
      taskId: 'b',
      snapshot: snapshot('b', { status: 'downloading', percent: 40 })
    })
    state = applyTaskEvent(state, {
      type: 'segment',
      taskId: 'b',
      segment: segment(3, 'downloading')
    })

    expect(state.tasks.find((task) => task.taskId === 'a')?.status).toBe(
      'inspecting'
    )
    expect(state.tasks.find((task) => task.taskId === 'b')?.percent).toBe(40)
    expect(state.segments['b'][3].status).toBe('downloading')
    expect(state.segments['a']).toBeUndefined()
  })

  it('selects the neighbor when the selected task is removed', () => {
    let state = createTaskUiState()
    state = upsertTask(state, snapshot('a'))
    state = upsertTask(state, snapshot('b'))
    state = upsertTask(state, snapshot('c'))
    state = selectTask(state, 'b')
    state = applySegment(state, 'b', segment(1))
    state = cacheTaskResult(state, 'b', fakeResult)
    state = applySegment(state, 'c', segment(2))

    const afterB = removeTask(state, 'b')
    expect(afterB.selectedTaskId).toBe('c')
    expect(afterB.segments['b']).toBeUndefined()
    expect(afterB.results['b']).toBeUndefined()
    expect(afterB.segments['c'][2].status).toBe('done')

    const afterC = removeTask(afterB, 'c')
    expect(afterC.selectedTaskId).toBe('a')

    const afterLast = removeTask(afterC, 'a')
    expect(afterLast.selectedTaskId).toBeNull()
    expect(afterLast.tasks).toEqual([])
  })

  it('keeps the selection when a different task is removed', () => {
    let state = upsertTask(createTaskUiState(), snapshot('a'))
    state = upsertTask(state, snapshot('b'))
    state = selectTask(state, 'b')

    const next = removeTask(state, 'a')

    expect(next.selectedTaskId).toBe('b')
    expect(next.tasks.map((task) => task.taskId)).toEqual(['b'])
  })

  it('ignores removal of an unknown task', () => {
    const state = upsertTask(createTaskUiState(), snapshot('a'))
    expect(removeTask(state, 'missing')).toBe(state)
  })

  it('clears cached results when a task loses hasResult', () => {
    let state = upsertTask(createTaskUiState(), snapshot('a'))
    state = cacheTaskResult(state, 'a', fakeResult)
    state = upsertTask(
      state,
      snapshot('a', { status: 'preparing', hasResult: true, updatedAt: 2_000 })
    )
    expect(state.results['a']).toBe(fakeResult)

    state = upsertTask(
      state,
      snapshot('a', {
        status: 'inspecting',
        hasResult: false,
        updatedAt: 3_000
      })
    )
    expect(state.results['a']).toBeUndefined()
  })

  it('merges task:list snapshots without regressing newer event state', () => {
    let state = createTaskUiState()
    state = upsertTask(
      state,
      snapshot('a', { status: 'downloading', percent: 50, updatedAt: 5_000 })
    )

    state = mergeTaskSnapshots(state, [
      snapshot('a', { status: 'inspecting', updatedAt: 1_000 }),
      snapshot('b', { status: 'completed', updatedAt: 2_000 })
    ])

    expect(state.tasks.map((task) => task.taskId)).toEqual(['a', 'b'])
    expect(state.tasks[0].status).toBe('downloading')
    expect(state.tasks[0].percent).toBe(50)
  })

  it('applies removed events by dropping the task', () => {
    let state = upsertTask(createTaskUiState(), snapshot('a'))
    state = applyTaskEvent(state, { type: 'removed', taskId: 'a' })

    expect(state.tasks).toEqual([])
    expect(state.selectedTaskId).toBeNull()
  })
})

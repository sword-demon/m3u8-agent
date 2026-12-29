import type {
  AppSettings,
  FetchResourceRequest,
  FetchResourceResponse,
  FfmpegStatus,
  InspectResult,
  SelectMediaRequest,
  SetKeyOverridesRequest
} from './types'
import type {
  SubmitTaskRequest,
  TaskEvent,
  TaskResult,
  TaskSnapshot
} from './tasks'

export interface M3U8AgentApi {
  platform: string
  getVersion: () => Promise<string>
  setYuanbaoCookie: (cookie: string) => Promise<void>
  submitTask: (request: SubmitTaskRequest) => Promise<TaskSnapshot>
  listTasks: () => Promise<TaskSnapshot[]>
  getTaskResult: (taskId: string) => Promise<TaskResult>
  pauseTask: (taskId: string) => Promise<TaskSnapshot>
  resumeTask: (taskId: string) => Promise<TaskSnapshot>
  cancelTask: (taskId: string) => Promise<TaskSnapshot>
  retryTask: (taskId: string) => Promise<TaskSnapshot>
  removeTask: (taskId: string) => Promise<void>
  onTaskEvent: (listener: (event: TaskEvent) => void) => () => void
  selectMedia: (request: SelectMediaRequest) => Promise<InspectResult>
  setKeyOverrides: (request: SetKeyOverridesRequest) => Promise<InspectResult>
  hlsFetch: (request: FetchResourceRequest) => Promise<FetchResourceResponse>
  getSettings: () => Promise<AppSettings>
  updateSettings: (patch: Partial<AppSettings>) => Promise<AppSettings>
  getFfmpegStatus: () => Promise<FfmpegStatus>
  openPath: (path: string) => Promise<void>
  revealPath: (path: string) => Promise<void>
  getLocalMediaUrl: (path: string) => Promise<string>
}

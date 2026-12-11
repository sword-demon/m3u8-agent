import type {
  AppSettings,
  ChooseSavePathRequest,
  ChooseSavePathResult,
  DownloadEvent,
  DownloadSnapshot,
  FetchResourceRequest,
  FetchResourceResponse,
  FfmpegStatus,
  InspectRequest,
  InspectResult,
  SelectMediaRequest,
  SetKeyOverridesRequest,
  StartDownloadRequest
} from './types'
import type {
  InspectTweetRequest,
  StartTwitterDownloadRequest,
  TwitterDownloadEvent,
  TwitterDownloadSnapshot,
  TwitterTweetResult
} from './twitter'

export interface M3U8AgentApi {
  platform: string
  getVersion: () => Promise<string>
  inspect: (request: InspectRequest) => Promise<InspectResult>
  selectMedia: (request: SelectMediaRequest) => Promise<InspectResult>
  setKeyOverrides: (request: SetKeyOverridesRequest) => Promise<InspectResult>
  hlsFetch: (request: FetchResourceRequest) => Promise<FetchResourceResponse>
  chooseSavePath: (
    request: ChooseSavePathRequest
  ) => Promise<ChooseSavePathResult>
  startDownload: (request: StartDownloadRequest) => Promise<DownloadSnapshot>
  pauseDownload: () => Promise<DownloadSnapshot>
  resumeDownload: () => Promise<DownloadSnapshot>
  cancelDownload: () => Promise<DownloadSnapshot>
  retryDownload: () => Promise<DownloadSnapshot>
  getDownloadSnapshot: () => Promise<DownloadSnapshot>
  onDownloadEvent: (listener: (event: DownloadEvent) => void) => () => void
  inspectTweet: (request: InspectTweetRequest) => Promise<TwitterTweetResult>
  startTwitterDownload: (
    request: StartTwitterDownloadRequest
  ) => Promise<TwitterDownloadSnapshot>
  pauseTwitterDownload: () => Promise<TwitterDownloadSnapshot>
  resumeTwitterDownload: () => Promise<TwitterDownloadSnapshot>
  cancelTwitterDownload: () => Promise<TwitterDownloadSnapshot>
  retryTwitterDownload: () => Promise<TwitterDownloadSnapshot>
  getTwitterDownloadSnapshot: () => Promise<TwitterDownloadSnapshot>
  onTwitterDownloadEvent: (
    listener: (event: TwitterDownloadEvent) => void
  ) => () => void
  getSettings: () => Promise<AppSettings>
  updateSettings: (patch: Partial<AppSettings>) => Promise<AppSettings>
  getFfmpegStatus: () => Promise<FfmpegStatus>
  openPath: (path: string) => Promise<void>
  revealPath: (path: string) => Promise<void>
  getLocalMediaUrl: (path: string) => Promise<string>
}

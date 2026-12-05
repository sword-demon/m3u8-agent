export interface HeaderInput {
  referer?: string
  userAgent?: string
  cookie?: string
  authorization?: string
}

export interface ResourceRange {
  start: number
  end: number
}

export interface FetchResourceRequest {
  sessionId: string
  url: string
  range?: ResourceRange
  resourceType?: string
}

export interface FetchResourceResponse {
  url: string
  finalUrl: string
  status: number
  statusText: string
  headers: Record<string, string>
  data: Uint8Array
}

export interface InspectRequest {
  url: string
  headers: HeaderInput
  networkMode?: NetworkMode
}

export interface SelectMediaRequest {
  sessionId: string
  variantId?: string
  audioId?: string | null
}

export interface KeyOverride {
  keyUri: string
  keyHex?: string
  ivHex?: string
}

export interface SetKeyOverridesRequest {
  sessionId: string
  overrides: KeyOverride[]
}

export interface VariantInfo {
  id: string
  levelIndex: number
  bandwidth: number
  averageBandwidth?: number
  width?: number
  height?: number
  codecs?: string
  frameRate?: number
  audioGroupId?: string
  subtitleGroupId?: string
  url: string
  label: string
}

export interface AudioRenditionInfo {
  id: string
  groupId: string
  name: string
  language?: string
  isDefault: boolean
  autoselect: boolean
  channels?: string
  url?: string
}

export type MediaContainer = 'ts' | 'fmp4' | 'mixed' | 'unknown'
export type IvSource = 'explicit' | 'derived' | 'none'

export interface ByteRange {
  length: number
  offset: number
}

export interface MediaMapInfo {
  url: string
  byteRange?: ByteRange
  keyId: string | null
  keyUri?: string
  ivHex?: string
  ivSource: IvSource
}

export interface SegmentInfo {
  index: number
  sequence: number
  url: string
  duration: number
  title?: string
  byteRange?: ByteRange
  map?: MediaMapInfo
  keyId: string | null
  keyUri?: string
  ivHex?: string
  ivSource: IvSource
  discontinuity: boolean
}

export interface KeyInfo {
  id: string
  scope: 'video' | 'audio'
  uri: string
  method: string
  keyFormat: string
  explicitIvHex?: string
  ivSource: IvSource
  segmentCount: number
  keyHex?: string
  keyBase64?: string
  error?: string
  overridden: boolean
}

export interface InspectResult {
  sessionId: string
  inputUrl: string
  finalUrl: string
  isMaster: boolean
  title: string
  duration: number
  targetDuration: number
  segmentCount: number
  audioSegmentCount: number
  mediaSequence: number
  encrypted: boolean
  playlistType?: string
  container: MediaContainer
  hasEndList: boolean
  variants: VariantInfo[]
  selectedVariantId: string | null
  audioRenditions: AudioRenditionInfo[]
  selectedAudioId: string | null
  segments: SegmentInfo[]
  audioSegments: SegmentInfo[]
  keys: KeyInfo[]
  warnings: string[]
}

export type TranscodeMode = 'remux' | 'compatible'

export interface StartDownloadRequest {
  sessionId: string
  outputPath: string
  concurrency: number
  transcodeMode: TranscodeMode
}

export type DownloadStatus =
  | 'idle'
  | 'preparing'
  | 'downloading'
  | 'paused'
  | 'finalizing'
  | 'completed'
  | 'failed'
  | 'cancelled'

export interface DownloadSnapshot {
  jobId: string | null
  status: DownloadStatus
  message: string
  totalSegments: number
  completedSegments: number
  failedSegments: number
  bytesDownloaded: number
  speedBytesPerSecond: number
  percent: number
  outputPath?: string
  error?: string
  startedAt?: number
  updatedAt: number
  canPause: boolean
  canResume: boolean
  canCancel: boolean
  canRetry: boolean
}

export interface DownloadSegmentState {
  scope: 'video' | 'audio'
  index: number
  status: 'pending' | 'downloading' | 'done' | 'failed'
  bytes?: number
  error?: string
}

export type DownloadEvent =
  | { type: 'snapshot'; snapshot: DownloadSnapshot }
  | { type: 'segment'; segment: DownloadSegmentState }

export type ListDensity = 'comfortable' | 'compact'
export type ThemePreference = 'light' | 'dark' | 'system'
export type NetworkMode = 'system' | 'direct'

export interface AppSettings {
  theme: ThemePreference
  networkMode: NetworkMode
  concurrency: number
  outputDir: string
  listDensity: ListDensity
  windowBounds?: {
    x?: number
    y?: number
    width: number
    height: number
  }
}

export interface FfmpegStatus {
  available: boolean
  path: string
  version?: string
  error?: string
}

export interface ChooseSavePathRequest {
  suggestedName: string
  directory?: string
}

export interface ChooseSavePathResult {
  canceled: boolean
  filePath?: string
  directory?: string
}

export function idleDownloadSnapshot(
  now = Date.now()
): DownloadSnapshot {
  return {
    jobId: null,
    status: 'idle',
    message: '等待开始',
    totalSegments: 0,
    completedSegments: 0,
    failedSegments: 0,
    bytesDownloaded: 0,
    speedBytesPerSecond: 0,
    percent: 0,
    updatedAt: now,
    canPause: false,
    canResume: false,
    canCancel: false,
    canRetry: false
  }
}

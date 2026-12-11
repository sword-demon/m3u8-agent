import { contextBridge, ipcRenderer } from 'electron'
import type { M3U8AgentApi } from '../shared/api'

const api: M3U8AgentApi = {
  platform: process.platform,
  getVersion: () => ipcRenderer.invoke('app:version'),
  inspect: (request) => ipcRenderer.invoke('hls:inspect', request),
  selectMedia: (request) => ipcRenderer.invoke('hls:select', request),
  setKeyOverrides: (request) =>
    ipcRenderer.invoke('hls:set-key-overrides', request),
  hlsFetch: (request) => ipcRenderer.invoke('hls:fetch', request),
  chooseSavePath: (request) =>
    ipcRenderer.invoke('dialog:choose-save-path', request),
  startDownload: (request) => ipcRenderer.invoke('download:start', request),
  pauseDownload: () => ipcRenderer.invoke('download:pause'),
  resumeDownload: () => ipcRenderer.invoke('download:resume'),
  cancelDownload: () => ipcRenderer.invoke('download:cancel'),
  retryDownload: () => ipcRenderer.invoke('download:retry'),
  getDownloadSnapshot: () => ipcRenderer.invoke('download:snapshot'),
  onDownloadEvent: (listener) => {
    const handler = (
      _event: Electron.IpcRendererEvent,
      payload: Parameters<typeof listener>[0]
    ): void => listener(payload)
    ipcRenderer.on('download:event', handler)
    return () => ipcRenderer.removeListener('download:event', handler)
  },
  inspectTweet: (request) => ipcRenderer.invoke('twitter:inspect', request),
  startTwitterDownload: (request) =>
    ipcRenderer.invoke('twitter:download-start', request),
  pauseTwitterDownload: () => ipcRenderer.invoke('twitter:download-pause'),
  resumeTwitterDownload: () => ipcRenderer.invoke('twitter:download-resume'),
  cancelTwitterDownload: () => ipcRenderer.invoke('twitter:download-cancel'),
  retryTwitterDownload: () => ipcRenderer.invoke('twitter:download-retry'),
  getTwitterDownloadSnapshot: () =>
    ipcRenderer.invoke('twitter:download-snapshot'),
  onTwitterDownloadEvent: (listener) => {
    const handler = (
      _event: Electron.IpcRendererEvent,
      payload: Parameters<typeof listener>[0]
    ): void => listener(payload)
    ipcRenderer.on('twitter:event', handler)
    return () => ipcRenderer.removeListener('twitter:event', handler)
  },
  getSettings: () => ipcRenderer.invoke('settings:get'),
  updateSettings: (patch) => ipcRenderer.invoke('settings:update', patch),
  getFfmpegStatus: () => ipcRenderer.invoke('ffmpeg:status'),
  openPath: (path) => ipcRenderer.invoke('shell:open-path', path),
  revealPath: (path) => ipcRenderer.invoke('shell:reveal-path', path),
  getLocalMediaUrl: (path) => ipcRenderer.invoke('media:local-url', path)
}

contextBridge.exposeInMainWorld('api', api)

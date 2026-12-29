import { contextBridge, ipcRenderer } from 'electron'
import type { M3U8AgentApi } from '../shared/api'

const api: M3U8AgentApi = {
  platform: process.platform,
  getVersion: () => ipcRenderer.invoke('app:version'),
  setYuanbaoCookie: (cookie) => ipcRenderer.invoke('channels:set-yuanbao-cookie', cookie),
  submitTask: (request) => ipcRenderer.invoke('task:submit', request),
  listTasks: () => ipcRenderer.invoke('task:list'),
  getTaskResult: (taskId) => ipcRenderer.invoke('task:result', taskId),
  pauseTask: (taskId) => ipcRenderer.invoke('task:pause', taskId),
  resumeTask: (taskId) => ipcRenderer.invoke('task:resume', taskId),
  cancelTask: (taskId) => ipcRenderer.invoke('task:cancel', taskId),
  retryTask: (taskId) => ipcRenderer.invoke('task:retry', taskId),
  removeTask: (taskId) => ipcRenderer.invoke('task:remove', taskId),
  onTaskEvent: (listener) => {
    const handler = (
      _event: Electron.IpcRendererEvent,
      payload: Parameters<typeof listener>[0]
    ): void => listener(payload)
    ipcRenderer.on('task:event', handler)
    return () => ipcRenderer.removeListener('task:event', handler)
  },
  selectMedia: (request) => ipcRenderer.invoke('hls:select', request),
  setKeyOverrides: (request) =>
    ipcRenderer.invoke('hls:set-key-overrides', request),
  hlsFetch: (request) => ipcRenderer.invoke('hls:fetch', request),
  getSettings: () => ipcRenderer.invoke('settings:get'),
  updateSettings: (patch) => ipcRenderer.invoke('settings:update', patch),
  getFfmpegStatus: () => ipcRenderer.invoke('ffmpeg:status'),
  openPath: (path) => ipcRenderer.invoke('shell:open-path', path),
  revealPath: (path) => ipcRenderer.invoke('shell:reveal-path', path),
  getLocalMediaUrl: (path) => ipcRenderer.invoke('media:local-url', path)
}

contextBridge.exposeInMainWorld('api', api)

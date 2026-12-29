import { app, ipcMain, shell } from 'electron'
import type {
  AppSettings,
  FetchResourceRequest,
  FfmpegStatus,
  SelectMediaRequest,
  SetKeyOverridesRequest
} from '@shared/types'
import type { SubmitTaskRequest } from '@shared/tasks'
import { setYuanbaoCookie } from './channels/api'
import { getFfmpegStatus } from './download/ffmpeg'
import { createLocalMediaUrl } from './media-protocol'
import { getSession } from './session-store'
import { getSettings, resetSettings, updateSettings } from './settings'
import { createTaskManager } from './tasks/runtime'

export const taskManager = createTaskManager()

export function registerIpcHandlers(): void {
  ipcMain.handle('app:version', () => app.getVersion())
  ipcMain.handle('channels:set-yuanbao-cookie', (_event, cookie: string) => setYuanbaoCookie(cookie))

  ipcMain.handle('task:submit', (_event, request: SubmitTaskRequest) =>
    taskManager.submit(request)
  )
  ipcMain.handle('task:list', () => taskManager.list())
  ipcMain.handle('task:result', (_event, taskId: string) =>
    taskManager.getResult(taskId)
  )
  ipcMain.handle('task:pause', (_event, taskId: string) =>
    taskManager.pause(taskId)
  )
  ipcMain.handle('task:resume', (_event, taskId: string) =>
    taskManager.resume(taskId)
  )
  ipcMain.handle('task:cancel', (_event, taskId: string) =>
    taskManager.cancel(taskId)
  )
  ipcMain.handle('task:retry', (_event, taskId: string) =>
    taskManager.retry(taskId)
  )
  ipcMain.handle('task:remove', (_event, taskId: string) =>
    taskManager.remove(taskId)
  )

  ipcMain.handle(
    'hls:select',
    async (_event, request: SelectMediaRequest) => {
      const session = getSession(request.sessionId)
      const result = await session.selectMedia(request)
      return result
    }
  )

  ipcMain.handle(
    'hls:set-key-overrides',
    async (_event, request: SetKeyOverridesRequest) => {
      const session = getSession(request.sessionId)
      const result = await session.setKeyOverrides(request)
      return result
    }
  )

  ipcMain.handle(
    'hls:fetch',
    async (_event, request: FetchResourceRequest) => {
      const session = getSession(request.sessionId)
      return session.fetchForHls(request)
    }
  )

  ipcMain.handle('settings:get', (): AppSettings => getSettings())
  ipcMain.handle(
    'settings:update',
    (_event, patch: Partial<AppSettings>): AppSettings => updateSettings(patch)
  )
  ipcMain.handle('settings:reset', (): AppSettings => resetSettings())

  ipcMain.handle(
    'ffmpeg:status',
    (): Promise<FfmpegStatus> => getFfmpegStatus()
  )

  ipcMain.handle('shell:open-path', async (_event, path: string) => {
    await shell.openPath(requirePath(path))
  })

  ipcMain.handle('shell:reveal-path', (_event, path: string) => {
    shell.showItemInFolder(requirePath(path))
  })

  ipcMain.handle('media:local-url', (_event, path: string) => {
    return createLocalMediaUrl(requirePath(path))
  })
}

function requirePath(path: string): string {
  if (!path) {
    throw new Error('路径为空')
  }
  return path
}

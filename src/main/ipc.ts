import { basename, dirname, join } from 'node:path'
import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  shell
} from 'electron'
import type { SaveDialogOptions } from 'electron'
import type {
  AppSettings,
  ChooseSavePathRequest,
  DownloadEvent,
  DownloadSnapshot,
  FetchResourceRequest,
  FfmpegStatus,
  InspectRequest,
  SelectMediaRequest,
  SetKeyOverridesRequest,
  StartDownloadRequest
} from '@shared/types'
import { DownloadManager } from './download/job'
import {
  availableFilePath,
  ensureMp4Extension,
  sanitizeFileName
} from './download/filename'
import { getFfmpegStatus } from './download/ffmpeg'
import { createInspection } from './hls/session'
import { createLocalMediaUrl } from './media-protocol'
import { getSession, setSession } from './session-store'
import {
  getSettings,
  resetSettings,
  updateSettings
} from './settings'

export const downloadManager = new DownloadManager((event: DownloadEvent) => {
  for (const window of BrowserWindow.getAllWindows()) {
    window.webContents.send('download:event', event)
  }
})

export function registerIpcHandlers(): void {
  ipcMain.handle('app:version', () => app.getVersion())

  ipcMain.handle('hls:inspect', async (_event, request: InspectRequest) => {
    const { session, summary } = await createInspection(request)
    setSession(session)
    return summary
  })

  ipcMain.handle(
    'hls:select',
    async (_event, request: SelectMediaRequest) => {
      const session = getSession(request.sessionId)
      const result = await session.selectMedia(request)
      setSession(session)
      return result
    }
  )

  ipcMain.handle(
    'hls:set-key-overrides',
    async (_event, request: SetKeyOverridesRequest) => {
      const session = getSession(request.sessionId)
      const result = await session.setKeyOverrides(request)
      setSession(session)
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

  ipcMain.handle(
    'dialog:choose-save-path',
    async (event, request: ChooseSavePathRequest) => {
      const settings = getSettings()
      const directory =
        request.directory ||
        settings.outputDir ||
        app.getPath('downloads')
      const suggested = ensureMp4Extension(
        sanitizeFileName(request.suggestedName || 'video.mp4')
      )
      const defaultPath = availableFilePath(directory, suggested)
      const owner = BrowserWindow.fromWebContents(event.sender)
      const options: SaveDialogOptions = {
        title: '保存 MP4',
        defaultPath,
        buttonLabel: '保存',
        filters: [{ name: 'MP4 视频', extensions: ['mp4'] }],
        properties: ['createDirectory', 'showOverwriteConfirmation']
      }
      const result = owner
        ? await dialog.showSaveDialog(owner, options)
        : await dialog.showSaveDialog(options)

      if (result.canceled || !result.filePath) {
        return { canceled: true }
      }

      const filePath = ensureMp4Extension(result.filePath)
      updateSettings({ outputDir: dirname(filePath) })
      return {
        canceled: false,
        filePath,
        directory: dirname(filePath)
      }
    }
  )

  ipcMain.handle(
    'download:start',
    async (_event, request: StartDownloadRequest) => {
      const session = getSession(request.sessionId)
      return downloadManager.start(session, {
        ...request,
        outputPath: ensureMp4Extension(request.outputPath)
      })
    }
  )

  ipcMain.handle('download:pause', () => downloadManager.pause())
  ipcMain.handle('download:resume', () => downloadManager.resume())
  ipcMain.handle('download:cancel', () => downloadManager.cancel())
  ipcMain.handle('download:retry', () => downloadManager.retry())
  ipcMain.handle('download:snapshot', () => downloadManager.snapshot())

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
    if (!path) {
      throw new Error('路径为空')
    }
    await shell.openPath(path)
  })

  ipcMain.handle('shell:reveal-path', (_event, path: string) => {
    if (!path) {
      throw new Error('路径为空')
    }
    shell.showItemInFolder(path)
  })

  ipcMain.handle('media:local-url', (_event, path: string) => {
    if (!path) {
      throw new Error('路径为空')
    }
    return createLocalMediaUrl(path)
  })
}

export function defaultOutputName(title: string): string {
  return `${sanitizeFileName(title)}.mp4`
}

export function outputDirectory(): string {
  return getSettings().outputDir || app.getPath('downloads')
}

export function suggestedPath(name: string): string {
  return join(outputDirectory(), ensureMp4Extension(basename(name)))
}

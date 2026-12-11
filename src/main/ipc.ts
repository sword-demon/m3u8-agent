import { dirname } from 'node:path'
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
import type {
  InspectTweetRequest,
  StartTwitterDownloadRequest,
  TwitterDownloadEvent
} from '@shared/twitter'
import { DownloadManager } from './download/job'
import { TwitterDownloadManager } from './twitter/download'
import { inspectTweet } from './twitter/api'
import { ensureMp4Extension, sanitizeFileName } from '@shared/filename'
import { availableFilePath } from './download/filename'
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

export const twitterDownloadManager = new TwitterDownloadManager(
  (event: TwitterDownloadEvent) => {
    for (const window of BrowserWindow.getAllWindows()) {
      window.webContents.send('twitter:event', event)
    }
  }
)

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
      if (twitterDownloadManager.hasActiveJob()) {
        throw new Error('已有下载任务正在进行')
      }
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
  ipcMain.handle('download:retry', () => {
    if (twitterDownloadManager.hasActiveJob()) {
      throw new Error('已有下载任务正在进行')
    }
    return downloadManager.retry()
  })
  ipcMain.handle('download:snapshot', () => downloadManager.snapshot())

  ipcMain.handle(
    'twitter:inspect',
    (_event, request: InspectTweetRequest) => inspectTweet(request)
  )
  ipcMain.handle(
    'twitter:download-start',
    (_event, request: StartTwitterDownloadRequest) => {
      if (!/^https?:\/\//i.test(request.variantUrl)) {
        throw new Error('视频地址必须是 http/https')
      }
      if (downloadManager.hasActiveJob()) {
        throw new Error('已有下载任务正在进行')
      }
      return twitterDownloadManager.start({
        ...request,
        outputPath: ensureMp4Extension(request.outputPath)
      })
    }
  )
  ipcMain.handle('twitter:download-pause', () =>
    twitterDownloadManager.pause()
  )
  ipcMain.handle('twitter:download-resume', () =>
    twitterDownloadManager.resume()
  )
  ipcMain.handle('twitter:download-cancel', () =>
    twitterDownloadManager.cancel()
  )
  ipcMain.handle('twitter:download-retry', () => {
    if (downloadManager.hasActiveJob()) {
      throw new Error('已有下载任务正在进行')
    }
    return twitterDownloadManager.retry()
  })
  ipcMain.handle('twitter:download-snapshot', () =>
    twitterDownloadManager.snapshot()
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


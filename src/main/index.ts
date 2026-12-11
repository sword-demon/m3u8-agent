import { join } from 'node:path'
import { app, BrowserWindow, dialog, shell } from 'electron'
import { cleanStaleDownloadTemp } from './download/job'
import {
  downloadManager,
  registerIpcHandlers,
  twitterDownloadManager
} from './ipc'
import {
  registerMediaProtocol,
  registerMediaScheme
} from './media-protocol'
import { getSettings, saveWindowBounds } from './settings'

app.setName('M3U8 Agent')
registerMediaScheme()

let quitting = false
let mainWindow: BrowserWindow | null = null
const hasSingleInstanceLock = app.requestSingleInstanceLock()
if (!hasSingleInstanceLock) {
  app.quit()
}

app.on('second-instance', () => {
  if (!mainWindow) {
    return
  }
  if (mainWindow.isMinimized()) {
    mainWindow.restore()
  }
  mainWindow.focus()
})

function createWindow(): void {
  const settings = getSettings()
  const savedBounds = settings.windowBounds
  const win = new BrowserWindow({
    width: savedBounds?.width ?? 1440,
    height: savedBounds?.height ?? 920,
    x: savedBounds?.x,
    y: savedBounds?.y,
    minWidth: 1080,
    minHeight: 720,
    show: false,
    // macOS 用隐藏式标题栏 + traffic lights；Windows 保持默认原生标题栏。
    ...(process.platform === 'darwin'
      ? {
          titleBarStyle: 'hiddenInset' as const,
          trafficLightPosition: { x: 16, y: 16 }
        }
      : {}),
    backgroundColor: '#0b1015',
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  })
  mainWindow = win

  win.once('ready-to-show', () => {
    win.show()
  })

  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://') || url.startsWith('http://')) {
      void shell.openExternal(url)
    }
    return { action: 'deny' }
  })

  win.webContents.on('will-navigate', (event, url) => {
    if (
      !url.startsWith('http://localhost') &&
      !url.startsWith('http://127.0.0.1') &&
      !url.startsWith('file://')
    ) {
      event.preventDefault()
    }
  })

  win.on('close', async (event) => {
    saveWindowBounds(win.getBounds())
    if (quitting || !hasActiveDownload()) {
      return
    }
    event.preventDefault()
    const choice = dialog.showMessageBoxSync(win, {
      type: 'warning',
      title: '下载进行中',
      message: '退出会取消当前下载并清理临时文件。',
      detail: '应用不会在后台继续下载，也不会跨重启续传。',
      buttons: ['取消下载并退出', '返回'],
      defaultId: 1,
      cancelId: 1
    })
    if (choice === 0) {
      quitting = true
      await cancelActiveDownloads()
      win.destroy()
    }
  })

  win.on('closed', () => {
    if (mainWindow === win) {
      mainWindow = null
    }
  })

  if (process.env.ELECTRON_RENDERER_URL) {
    void win.loadURL(process.env.ELECTRON_RENDERER_URL)
  } else {
    void win.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

app.whenReady().then(async () => {
  if (!hasSingleInstanceLock) {
    return
  }
  await cleanStaleDownloadTemp()
  registerMediaProtocol()
  registerIpcHandlers()
  createWindow()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow()
    }
  })
})

app.on('before-quit', (event) => {
  if (quitting || !hasActiveDownload()) {
    return
  }
  event.preventDefault()
  const choice = dialog.showMessageBoxSync({
    type: 'warning',
    title: '下载进行中',
    message: '退出会取消当前下载并清理临时文件。',
    buttons: ['取消下载并退出', '返回'],
    defaultId: 1,
    cancelId: 1
  })
  if (choice === 0) {
    quitting = true
    void cancelActiveDownloads().finally(() => {
      app.quit()
    })
  }
})

function hasActiveDownload(): boolean {
  return (
    downloadManager.hasActiveJob() || twitterDownloadManager.hasActiveJob()
  )
}

async function cancelActiveDownloads(): Promise<void> {
  await Promise.all([
    downloadManager.cancelForQuit(),
    twitterDownloadManager.cancelForQuit()
  ])
}

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})

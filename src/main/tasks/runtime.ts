import { mkdir } from 'node:fs/promises'
import { app, BrowserWindow } from 'electron'
import type { DownloadEvent } from '@shared/types'
import { inspectChannels } from '../channels/api'
import { inspectDouyin } from '../douyin/api'
import { DirectDownloadJob, type DirectDownloadEvent } from '../download/direct'
import { DownloadJob } from '../download/job'
import { getFfmpegStatus } from '../download/ffmpeg'
import { createInspection } from '../hls/session'
import { deleteSession, setSession } from '../session-store'
import { getSettings } from '../settings'
import { inspectTweet } from '../twitter/api'
import { TaskManager, type TaskManagerDeps } from './manager'

export function createTaskManager(): TaskManager {
  const deps: TaskManagerDeps = {
    emit: (event) => {
      for (const window of BrowserWindow.getAllWindows()) {
        window.webContents.send('task:event', event)
      }
    },
    inspectHls: (request) => createInspection(request),
    inspectTweet: (request) => inspectTweet(request),
    inspectChannels,
    inspectDouyin,
    registerSession: (session) => setSession(session),
    removeSession: (sessionId) => deleteSession(sessionId),
    getSettings: () => getSettings(),
    resolveDownloadDir: async () => {
      const configured = getSettings().outputDir.trim()
      const directory = configured || app.getPath('downloads')
      await mkdir(directory, { recursive: true })
      return directory
    },
    isFfmpegAvailable: async () => (await getFfmpegStatus()).available,
    createHlsJob: (session, request, emit: (event: DownloadEvent) => void) =>
      new DownloadJob(session, request, emit),
    createDirectJob: (
      request,
      emit: (event: DirectDownloadEvent) => void
    ) => new DirectDownloadJob(request, emit)
  }
  return new TaskManager(deps)
}

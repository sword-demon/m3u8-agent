import type { InspectionSession } from './hls/session'

let currentSession: InspectionSession | null = null

export function setSession(session: InspectionSession): void {
  currentSession = session
}

export function getSession(sessionId?: string): InspectionSession {
  if (!currentSession) {
    throw new Error('尚未解析任何 m3u8 链接')
  }
  if (sessionId && currentSession.id !== sessionId) {
    throw new Error('解析会话已失效，请重新解析链接')
  }
  return currentSession
}

export function clearSession(): void {
  currentSession = null
}

import type { InspectionSession } from './hls/session'

const sessions = new Map<string, InspectionSession>()

export function setSession(session: InspectionSession): void {
  sessions.set(session.id, session)
}

export function getSession(sessionId?: string): InspectionSession {
  if (!sessionId) {
    if (sessions.size === 0) {
      throw new Error('尚未解析任何 m3u8 链接')
    }
    throw new Error('解析会话已失效，请重新解析链接')
  }
  const session = sessions.get(sessionId)
  if (!session) {
    throw new Error(
      sessions.size === 0
        ? '尚未解析任何 m3u8 链接'
        : '解析会话已失效，请重新解析链接'
    )
  }
  return session
}

export function deleteSession(sessionId: string): void {
  sessions.delete(sessionId)
}

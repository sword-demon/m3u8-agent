import { afterEach, describe, expect, it } from 'vitest'
import type { InspectionSession } from '../src/main/hls/session'
import {
  deleteSession,
  getSession,
  setSession
} from '../src/main/session-store'

function fakeSession(id: string): InspectionSession {
  return { id } as unknown as InspectionSession
}

const createdIds: string[] = []

function store(id: string): InspectionSession {
  const session = fakeSession(id)
  createdIds.push(id)
  setSession(session)
  return session
}

describe('session store', () => {
  afterEach(() => {
    for (const id of createdIds.splice(0)) {
      deleteSession(id)
    }
  })

  it('keeps multiple sessions addressable by id', () => {
    const a = store('session-a')
    const b = store('session-b')

    expect(getSession('session-a')).toBe(a)
    expect(getSession('session-b')).toBe(b)
  })

  it('throws the stale-session error for unknown or missing ids', () => {
    store('session-a')

    expect(() => getSession('missing')).toThrow('解析会话已失效')
    expect(() => getSession(undefined)).toThrow('解析会话已失效')
    expect(() => getSession('')).toThrow('解析会话已失效')
  })

  it('throws the no-session error when the store is empty', () => {
    expect(() => getSession('anything')).toThrow('尚未解析任何 m3u8 链接')
    expect(() => getSession()).toThrow('尚未解析任何 m3u8 链接')
  })

  it('deletes only the requested session', () => {
    const a = store('session-a')
    const b = store('session-b')

    deleteSession('session-a')

    expect(() => getSession('session-a')).toThrow('解析会话已失效')
    expect(getSession('session-b')).toBe(b)
    expect(a.id).toBe('session-a')
  })

  it('treats deleting a missing session as a no-op and allows re-adding an id', () => {
    expect(() => deleteSession('never-stored')).not.toThrow()

    store('session-a')
    deleteSession('session-a')
    const replacement = store('session-a')

    expect(getSession('session-a')).toBe(replacement)
  })
})

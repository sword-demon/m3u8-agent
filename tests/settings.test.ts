import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { app } from 'electron'
import { afterEach, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({
  app: {
    commandLine: { hasSwitch: vi.fn() },
    getPath: vi.fn(),
    setPath: vi.fn()
  }
}))

const home = mkdtempSync(join(tmpdir(), 'streamquay-settings-'))

afterEach(() => {
  rmSync(home, { recursive: true, force: true })
  vi.resetModules()
  vi.resetAllMocks()
})

it('loads a previous installation’s settings from the same user data directory', async () => {
  const previousProfile = join(home, 'M3U8 Agent')
  const previous = {
    theme: 'dark',
    networkMode: 'direct',
    concurrency: 12,
    outputDir: join(home, 'Videos'),
    listDensity: 'compact',
    windowBounds: { x: 20, y: 50, width: 1200, height: 800 }
  }
  mkdirSync(previousProfile, { recursive: true })
  writeFileSync(join(previousProfile, 'settings.json'), JSON.stringify(previous))
  let profile = join(home, 'StreamQuay')
  vi.mocked(app.getPath).mockImplementation((name) => name === 'appData' ? home : profile)
  vi.mocked(app.setPath).mockImplementation((_name, path) => {
    profile = path
  })

  const { preserveUserDataPath, getSettings } = await import('../src/main/settings')
  preserveUserDataPath()

  expect(profile).toBe(previousProfile)
  expect(getSettings()).toEqual(previous)
})

it('keeps an explicit --user-data-dir override isolated', async () => {
  vi.mocked(app.commandLine.hasSwitch).mockImplementation((name) => name === 'user-data-dir')
  const { preserveUserDataPath } = await import('../src/main/settings')

  preserveUserDataPath()

  expect(app.setPath).not.toHaveBeenCalled()
})

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { app } from 'electron'
import { DEFAULT_SETTINGS } from '@shared/settings'
import type {
  AppSettings,
  ListDensity,
  NetworkMode,
  ThemePreference
} from '@shared/types'

let loaded: AppSettings | null = null

export function preserveUserDataPath(): void {
  if (app.commandLine.hasSwitch('user-data-dir')) {
    return
  }
  // Keep the existing settings and single-instance lock across the rename.
  const path = join(app.getPath('appData'), 'M3U8 Agent')
  mkdirSync(path, { recursive: true, mode: 0o700 })
  app.setPath('userData', path)
}

function settingsPath(): string {
  return join(app.getPath('userData'), 'settings.json')
}

function clampConcurrency(value: unknown): number {
  const numeric = Number(value)
  if (!Number.isFinite(numeric)) {
    return DEFAULT_SETTINGS.concurrency
  }
  return Math.min(32, Math.max(1, Math.round(numeric)))
}

function isTheme(value: unknown): value is ThemePreference {
  return value === 'light' || value === 'dark' || value === 'system'
}

function isDensity(value: unknown): value is ListDensity {
  return value === 'comfortable' || value === 'compact'
}

function isNetworkMode(value: unknown): value is NetworkMode {
  return value === 'system' || value === 'direct'
}

function sanitize(input: Partial<AppSettings>): AppSettings {
  const windowBounds =
    input.windowBounds &&
    Number.isFinite(input.windowBounds.width) &&
    Number.isFinite(input.windowBounds.height)
      ? {
          x: Number.isFinite(input.windowBounds.x)
            ? Math.round(input.windowBounds.x as number)
            : undefined,
          y: Number.isFinite(input.windowBounds.y)
            ? Math.round(input.windowBounds.y as number)
            : undefined,
          width: Math.max(1080, Math.round(input.windowBounds.width)),
          height: Math.max(720, Math.round(input.windowBounds.height))
        }
      : undefined

  return {
    theme: isTheme(input.theme) ? input.theme : DEFAULT_SETTINGS.theme,
    networkMode: isNetworkMode(input.networkMode)
      ? input.networkMode
      : DEFAULT_SETTINGS.networkMode,
    concurrency: clampConcurrency(
      input.concurrency ?? DEFAULT_SETTINGS.concurrency
    ),
    outputDir:
      typeof input.outputDir === 'string' ? input.outputDir : '',
    listDensity: isDensity(input.listDensity)
      ? input.listDensity
      : DEFAULT_SETTINGS.listDensity,
    windowBounds
  }
}

export function getSettings(): AppSettings {
  if (loaded) {
    return structuredClone(loaded)
  }

  let persisted: Partial<AppSettings> = {}
  try {
    const raw = readFileSync(settingsPath(), 'utf8')
    persisted = JSON.parse(raw) as Partial<AppSettings>
  } catch {
    persisted = {}
  }

  loaded = sanitize({ ...DEFAULT_SETTINGS, ...persisted })
  return structuredClone(loaded)
}

export function updateSettings(patch: Partial<AppSettings>): AppSettings {
  const next = sanitize({ ...getSettings(), ...patch })
  loaded = next
  try {
    const file = settingsPath()
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, `${JSON.stringify(next, null, 2)}\n`, {
      encoding: 'utf8',
      mode: 0o600
    })
  } catch {
    // Settings are non-critical; keep the in-memory value if disk is unavailable.
  }
  return structuredClone(next)
}

export function resetSettings(): AppSettings {
  loaded = { ...DEFAULT_SETTINGS }
  return updateSettings({ ...DEFAULT_SETTINGS })
}

export function saveWindowBounds(bounds: {
  x?: number
  y?: number
  width: number
  height: number
}): void {
  updateSettings({ windowBounds: bounds })
}

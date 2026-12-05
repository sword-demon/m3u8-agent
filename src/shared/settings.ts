import type { AppSettings } from './types'

export const DEFAULT_SETTINGS: AppSettings = {
  theme: 'system',
  networkMode: 'system',
  concurrency: 8,
  outputDir: '',
  listDensity: 'comfortable'
}

export const CONCURRENCY_OPTIONS = [2, 4, 6, 8, 12, 16, 24, 32]

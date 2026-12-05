import { existsSync } from 'node:fs'
import { join } from 'node:path'
export { ensureMp4Extension, sanitizeFileName } from '@shared/filename'
import { ensureMp4Extension, sanitizeFileName } from '@shared/filename'

export function availableFilePath(directory: string, fileName: string): string {
  const normalized = ensureMp4Extension(sanitizeFileName(fileName))
  const first = join(directory, normalized)
  if (!existsSync(first)) {
    return first
  }

  const stem = normalized.replace(/\.mp4$/i, '')
  for (let index = 1; index < 10_000; index += 1) {
    const candidate = join(directory, `${stem} (${index}).mp4`)
    if (!existsSync(candidate)) {
      return candidate
    }
  }
  return join(directory, `${stem}_${Date.now()}.mp4`)
}

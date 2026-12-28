import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { ensureMp4Extension, sanitizeFileName } from '@shared/filename'

export function availableFilePath(
  directory: string,
  fileName: string,
  isTaken: (path: string) => boolean = existsSync
): string {
  const normalized = ensureMp4Extension(sanitizeFileName(fileName))
  const first = join(directory, normalized)
  if (!isTaken(first)) {
    return first
  }

  const stem = normalized.replace(/\.mp4$/i, '')
  for (let index = 1; index < 10_000; index += 1) {
    const candidate = join(directory, `${stem} (${index}).mp4`)
    if (!isTaken(candidate)) {
      return candidate
    }
  }
  return join(directory, `${stem}_${Date.now()}.mp4`)
}

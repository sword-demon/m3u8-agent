import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { availableFilePath } from '../src/main/download/filename'
import {
  defaultFileName,
  ensureMp4Extension,
  sanitizeFileName
} from '../src/shared/filename'

describe('filename helpers', () => {
  it('sanitizes path separators, control characters and trailing dots', () => {
    expect(sanitizeFileName('  ../a/b:c*?"<>|  ')).toBe('a_b_c')
    expect(sanitizeFileName('...')).toBe('video')
    expect(sanitizeFileName('视频 / 01')).toBe('视频 _ 01')
  })

  it('keeps a single mp4 extension', () => {
    expect(ensureMp4Extension('clip')).toBe('clip.mp4')
    expect(ensureMp4Extension('clip.MP4')).toBe('clip.MP4')
  })

  it('builds a stable default filename', () => {
    const name = defaultFileName(
      '演示视频',
      1080,
      new Date('2026-12-05T10:11:12')
    )
    expect(name).toBe('演示视频_1080p_20261205-101112.mp4')
  })
})

describe('availableFilePath', () => {
  const tempDirs: string[] = []

  afterEach(() => {
    for (const dir of tempDirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('skips a name the predicate reports as taken', () => {
    const taken = new Set([join('/output', 'clip.mp4')])
    expect(
      availableFilePath('/output', 'clip.mp4', (path) => taken.has(path))
    ).toBe(join('/output', 'clip (1).mp4'))
  })

  it('returns the original name when nothing is taken', () => {
    expect(availableFilePath('/output', 'clip.mp4', () => false)).toBe(
      join('/output', 'clip.mp4')
    )
  })

  it('keeps counting when earlier numbered candidates are taken', () => {
    const taken = new Set([
      join('/output', 'clip.mp4'),
      join('/output', 'clip (1).mp4')
    ])
    expect(
      availableFilePath('/output', 'clip.mp4', (path) => taken.has(path))
    ).toBe(join('/output', 'clip (2).mp4'))
  })

  it('falls back to existsSync when no predicate is passed', () => {
    const dir = mkdtempSync(join(tmpdir(), 'm3u8-filename-'))
    tempDirs.push(dir)
    expect(availableFilePath(dir, 'clip.mp4')).toBe(join(dir, 'clip.mp4'))
    writeFileSync(join(dir, 'clip.mp4'), 'already here')
    expect(availableFilePath(dir, 'clip.mp4')).toBe(join(dir, 'clip (1).mp4'))
  })
})

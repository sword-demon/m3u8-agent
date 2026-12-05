import { describe, expect, it } from 'vitest'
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

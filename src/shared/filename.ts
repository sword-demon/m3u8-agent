export function sanitizeFileName(value: string): string {
  const cleaned = value
    .normalize('NFC')
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/[\\/:*?"<>|]/g, '_')
    .replace(/\s+/g, ' ')
    .replace(/^[._\s]+/, '')
    .replace(/[._\s]+$/g, '')
    .trim()

  const clipped = cleaned.slice(0, 120).trim()
  return clipped || 'video'
}

export function ensureMp4Extension(value: string): string {
  return /\.mp4$/i.test(value) ? value : `${value}.mp4`
}

export function defaultFileName(
  title: string,
  height?: number,
  now = new Date()
): string {
  const timestamp = [
    now.getFullYear(),
    String(now.getMonth() + 1).padStart(2, '0'),
    String(now.getDate()).padStart(2, '0'),
    '-',
    String(now.getHours()).padStart(2, '0'),
    String(now.getMinutes()).padStart(2, '0'),
    String(now.getSeconds()).padStart(2, '0')
  ].join('')
  const heightPart = height ? `_${height}p` : ''
  return `${sanitizeFileName(title)}${heightPart}_${timestamp}.mp4`
}

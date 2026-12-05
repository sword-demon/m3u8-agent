export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) {
    return '0 B'
  }
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  const index = Math.min(
    units.length - 1,
    Math.floor(Math.log(bytes) / Math.log(1024))
  )
  const value = bytes / 1024 ** index
  return `${value >= 100 || index === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[index]}`
}

export function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) {
    return '00:00'
  }
  const total = Math.round(seconds)
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const rest = total % 60
  return hours > 0
    ? `${hours}:${String(minutes).padStart(2, '0')}:${String(rest).padStart(2, '0')}`
    : `${String(minutes).padStart(2, '0')}:${String(rest).padStart(2, '0')}`
}

export function formatBitrate(bitsPerSecond: number): string {
  if (!Number.isFinite(bitsPerSecond) || bitsPerSecond <= 0) {
    return '未知'
  }
  if (bitsPerSecond >= 1_000_000) {
    return `${(bitsPerSecond / 1_000_000).toFixed(1)} Mbps`
  }
  return `${Math.round(bitsPerSecond / 1000)} kbps`
}

export function formatSpeed(bytesPerSecond: number): string {
  if (!Number.isFinite(bytesPerSecond) || bytesPerSecond <= 0) {
    return '—'
  }
  return `${formatBytes(bytesPerSecond)}/s`
}

export function formatPercent(value: number): string {
  return `${Math.min(100, Math.max(0, Math.round(value)))}%`
}

export function formatResolution(
  width?: number,
  height?: number
): string {
  if (!width || !height) {
    return '未知分辨率'
  }
  return `${width} × ${height}`
}

export function formatDate(value: number | string | Date): string {
  const date = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(date.getTime())) {
    return '—'
  }
  return new Intl.DateTimeFormat('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false
  }).format(date)
}

export function hostFromUrl(value: string): string {
  try {
    return new URL(value).host
  } catch {
    return value
  }
}

export function shortUrl(value: string, max = 72): string {
  if (value.length <= max) {
    return value
  }
  try {
    const url = new URL(value)
    const tail = `${url.pathname}${url.search}`.slice(-Math.max(20, max - 20))
    return `${url.host}/…${tail}`
  } catch {
    return `${value.slice(0, max - 1)}…`
  }
}

export function containerLabel(container: string): string {
  switch (container) {
    case 'ts':
      return 'MPEG-TS'
    case 'fmp4':
      return 'fMP4'
    case 'mixed':
      return '混合容器'
    default:
      return '未知容器'
  }
}

export function scopeLabel(scope: string): string {
  return scope === 'audio' ? '音频轨' : '视频轨'
}

export function codecLabel(codecs: string | undefined): string {
  if (!codecs) {
    return '未声明'
  }
  return codecs
    .split(',')
    .map((codec) => codec.trim())
    .filter(Boolean)
    .join(' · ')
}

export function plural(count: number, unit: string): string {
  return `${count} ${unit}`
}

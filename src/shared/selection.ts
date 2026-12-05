import type { AudioRenditionInfo, VariantInfo } from './types'

export function audioOptionsForGroup(
  renditions: AudioRenditionInfo[],
  groupId: string | undefined
): AudioRenditionInfo[] {
  if (!groupId) {
    return []
  }
  return renditions.filter((item) => item.groupId === groupId && item.url)
}

export function audioOptionsForVariant(
  variant: VariantInfo | undefined,
  renditions: AudioRenditionInfo[]
): AudioRenditionInfo[] {
  return audioOptionsForGroup(renditions, variant?.audioGroupId)
}

export function pickAudioRendition(
  renditions: AudioRenditionInfo[],
  groupId: string | undefined,
  requestedId: string | null | undefined
): AudioRenditionInfo | undefined {
  if (!groupId || requestedId === null) {
    return undefined
  }
  const candidates = audioOptionsForGroup(renditions, groupId)
  if (candidates.length === 0) {
    return undefined
  }
  return (
    candidates.find((item) => item.id === requestedId) ||
    candidates.find((item) => item.isDefault) ||
    candidates.find((item) => item.autoselect) ||
    candidates[0]
  )
}

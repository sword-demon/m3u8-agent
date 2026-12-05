import type {
  AudioRenditionInfo,
  InspectResult,
  VariantInfo
} from '@shared/types'

export function selectedVariantOf(
  result: InspectResult
): VariantInfo | undefined {
  return result.variants.find(
    (variant) => variant.id === result.selectedVariantId
  )
}

export function selectedAudioOf(
  result: InspectResult
): AudioRenditionInfo | undefined {
  return result.audioRenditions.find(
    (audio) => audio.id === result.selectedAudioId
  )
}

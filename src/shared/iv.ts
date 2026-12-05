import type { IvSource } from './types'

export function ivAfterOverride(
  current: { ivHex?: string; ivSource: IvSource },
  overrideIvHex: string | undefined
): { ivHex?: string; ivSource: IvSource } {
  if (overrideIvHex) {
    return { ivHex: overrideIvHex, ivSource: 'explicit' }
  }
  if (current.ivHex) {
    return { ivHex: current.ivHex, ivSource: current.ivSource }
  }
  return { ivHex: undefined, ivSource: 'none' }
}

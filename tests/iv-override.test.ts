import { describe, expect, it } from 'vitest'
import { ivAfterOverride } from '../src/shared/iv'

describe('ivAfterOverride', () => {
  it('uses one rule for a segment, its map, and its key', () => {
    const override = '0102030405060708090a0b0c0d0e0f10'
    const cases = [
      { ivHex: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', ivSource: 'explicit' as const },
      { ivHex: '00000000000000000000000000000007', ivSource: 'derived' as const },
      { ivHex: undefined, ivSource: 'none' as const }
    ]

    expect(
      cases.map((item) => ivAfterOverride(item, override))
    ).toEqual([
      { ivHex: override, ivSource: 'explicit' },
      { ivHex: override, ivSource: 'explicit' },
      { ivHex: override, ivSource: 'explicit' }
    ])
    expect(ivAfterOverride(cases[1], undefined)).toEqual({
      ivHex: cases[1].ivHex,
      ivSource: 'derived'
    })
  })
})

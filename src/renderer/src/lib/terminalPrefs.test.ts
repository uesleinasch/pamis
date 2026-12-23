import { describe, expect, it } from 'vitest'
import { clampTerminalZoom } from './terminalPrefs'

describe('clampTerminalZoom', () => {
  it.each([
    [100, 100],
    [137, 140],
    [0, 70],
    [999, 200],
    [Infinity, 200]
  ])('%s vira %s', (zoom, expected) => {
    expect(clampTerminalZoom(zoom)).toBe(expected)
  })
})

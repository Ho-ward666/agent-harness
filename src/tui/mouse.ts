export interface MouseClick {
  readonly x: number
  readonly y: number
}

/**
 * Parses SGR mouse presses (DECSET 1006). Ink does not expose mouse events,
 * so the TUI enables reporting and reads the raw escape sequences itself.
 */
export function parseMouseClick(chunk: string): MouseClick | undefined {
  for (const match of chunk.matchAll(/\x1b\[<(\d+);(\d+);(\d+)M/g)) {
    const button = Number(match[1])
    if ((button & 3) !== 0 || (button & 64) !== 0) continue
    return { x: Number(match[2]), y: Number(match[3]) }
  }
  return undefined
}

import { Box, Text } from 'ink'
import React from 'react'

const GLYPHS: Readonly<Record<string, readonly string[]>> = {
  N: ['#   #', '##  #', '# # #', '#  ##', '#   #'],
  A: [' ### ', '#   #', '#####', '#   #', '#   #'],
  I: ['#####', '  #  ', '  #  ', '  #  ', '#####'],
  W: ['#   #', '#   #', '# # #', '## ##', '#   #'],
  E: ['#####', '#    ', '#### ', '#    ', '#####'],
  S: ['#####', '#    ', '#####', '    #', '#####'],
  '-': ['     ', '     ', '#####', '     ', '     '],
  ' ': ['  ', '  ', '  ', '  ', '  '],
}

const HEIGHT = 5

export function renderBigText(text: string): { readonly rows: readonly string[]; readonly width: number } {
  const lines: string[] = Array.from({ length: HEIGHT }, () => '')
  let width = 0

  for (const char of [...text.toUpperCase()]) {
    const glyph = GLYPHS[char] ?? GLYPHS[' ']!
    for (let row = 0; row < HEIGHT; row += 1) {
      lines[row] += `${glyph[row] ?? ''} `
    }
    width += (glyph[0]?.length ?? 2) + 1
  }
  width = Math.max(0, width - 1)

  return {
    rows: lines.map((line) => line.slice(0, width).replace(/\s+$/, '')),
    width,
  }
}

export interface BigTextProps {
  readonly text: string
  readonly color?: string
}

export function BigText({
  text,
  color = '#FFD95E',
}: BigTextProps) {
  const { rows } = renderBigText(text)

  return (
    <Box flexDirection="column">
      {rows.map((row, index) => (
        <Text key={index}>
          {runsOf(row).map((run, position) => (
            <Text
              key={position}
              {...(run.char === '#' ? { color } : {})}
            >
              {run.char === ' ' ? ' '.repeat(run.length) : '█'.repeat(run.length)}
            </Text>
          ))}
        </Text>
      ))}
    </Box>
  )
}

function runsOf(row: string): { readonly char: string; readonly length: number }[] {
  const runs: { char: string; length: number }[] = []
  for (const char of row) {
    const last = runs.at(-1)
    if (last?.char === char) last.length += 1
    else runs.push({ char, length: 1 })
  }
  return runs
}

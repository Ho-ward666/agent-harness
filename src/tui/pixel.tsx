import { Box, Text } from 'ink'
import React from 'react'
import { COVER_WIDTH, pixelRuns } from './cover-art.js'

export interface PixelArtProps {
  readonly pixels: readonly string[]
}

export function PixelArt({ pixels }: PixelArtProps) {
  const width = pixels[0]?.length ?? COVER_WIDTH
  const rows = []

  for (let y = 0; y < pixels.length; y += 2) {
    const top = pixels[y] ?? ''
    const bottom = pixels[y + 1] ?? ' '.repeat(width)

    rows.push(
      <Text key={y}>
        {pixelRuns(top, bottom).map((run, index) => (
          <Text
            key={index}
            {...(run.fg ? { color: run.fg } : {})}
            {...(run.bg ? { backgroundColor: run.bg } : {})}
          >
            {run.text}
          </Text>
        ))}
      </Text>,
    )
  }
  return <Box flexDirection="column">{rows}</Box>
}

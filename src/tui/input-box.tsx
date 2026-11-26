import { Box, Text } from 'ink'
import React from 'react'

export interface InputBoxProps {
  readonly value: string
  readonly placeholder: string
  readonly width: number
  readonly cursorOn: boolean
  readonly busy?: string
}

export function InputBox({ value, placeholder, width, cursorOn, busy }: InputBoxProps) {
  const available = Math.max(10, width - 8)
  const shown = value.length > available ? `…${value.slice(-(available - 1))}` : value
  const hint = value ? '' : busy ? `${busy}…` : placeholder

  return (
    <Box
      borderStyle="round"
      borderColor={busy ? '#B98A3E' : '#6F6F6F'}
      paddingX={1}
      width={width}
    >
      <Text color="#7CC576">{'> '}</Text>
      {shown ? <Text>{shown}</Text> : null}
      <Text color="#FFD95E">{cursorOn ? '█' : ' '}</Text>
      {hint ? <Text dimColor>{hint}</Text> : null}
    </Box>
  )
}

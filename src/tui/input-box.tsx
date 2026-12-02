import { Box, Text } from 'ink'
import type { DOMElement } from 'ink'
import React, { forwardRef } from 'react'
import { windowFor } from './input-cursor.js'

export interface InputBoxProps {
  readonly value: string
  readonly cursor: number
  readonly placeholder: string
  readonly width: number
  readonly cursorOn: boolean
  readonly busy?: string
}

export const InputBox = forwardRef<DOMElement, InputBoxProps>(function InputBox(
  { value, cursor, placeholder, width, cursorOn, busy },
  ref,
) {
  const available = Math.max(10, width - 8)
  const view = windowFor(value, cursor, available)
  const hint = value ? '' : busy ? `${busy}…` : placeholder

  return (
    <Box
      ref={ref}
      borderStyle="round"
      borderColor={busy ? '#B98A3E' : '#6F6F6F'}
      paddingX={1}
      width={width}
    >
      <Text color="#7CC576">{'> '}</Text>
      {view.prefix ? <Text dimColor>…</Text> : null}
      {view.before ? <Text>{view.before}</Text> : null}
      <Text inverse={cursorOn}>{view.at}</Text>
      {view.after ? <Text>{view.after}</Text> : null}
      {hint ? <Text dimColor>{hint}</Text> : null}
    </Box>
  )
})

export interface InputWindow {
  readonly prefix: boolean
  readonly before: string
  readonly at: string
  readonly after: string
}

export function charWidth(char: string): number {
  const code = char.codePointAt(0) ?? 0
  if (code < 32) return 0
  if (
    (code >= 0x1100 && code <= 0x115f)
    || (code >= 0x2e80 && code <= 0xa4cf)
    || (code >= 0xac00 && code <= 0xd7a3)
    || (code >= 0xf900 && code <= 0xfaff)
    || (code >= 0xfe30 && code <= 0xfe4f)
    || (code >= 0xff00 && code <= 0xff60)
    || (code >= 0xffe0 && code <= 0xffe6)
    || (code >= 0x1f300 && code <= 0x1faff)
    || (code >= 0x20000 && code <= 0x3fffd)
  ) {
    return 2
  }
  return 1
}

export function textWidth(text: string): number {
  let width = 0
  for (const char of text) width += charWidth(char)
  return width
}

/** Keeps the cursor cell visible inside `width` columns. */
export function windowFor(value: string, cursor: number, width: number): InputWindow {
  const chars = Array.from(value)
  const index = clamp(cursor, 0, chars.length)
  const start = windowStart(chars, index, width)
  const before = chars.slice(start, index).join('')
  const at = chars[index] ?? ' '
  const prefix = start > 0

  let budget = width - (prefix ? 1 : 0) - textWidth(before) - charWidth(at)
  const after: string[] = []
  for (const char of chars.slice(index + 1)) {
    const size = charWidth(char)
    if (budget < size) break
    after.push(char)
    budget -= size
  }

  return { prefix, before, at, after: after.join('') }
}

/** Maps a click column inside the input area to a cursor index. */
export function cursorFromColumn(
  value: string,
  cursor: number,
  column: number,
  width: number,
): number {
  const chars = Array.from(value)
  const index = clamp(cursor, 0, chars.length)
  const start = windowStart(chars, index, width)
  let remaining = column - (start > 0 ? 1 : 0)
  if (remaining <= 0) return start

  let used = 0
  for (let position = start; position < chars.length; position += 1) {
    const size = charWidth(chars[position] ?? '')
    if (remaining < used + size) return position
    used += size
  }
  return chars.length
}

function windowStart(chars: readonly string[], cursor: number, width: number): number {
  let start = 0
  while (start < cursor) {
    const prefix = start > 0 ? 1 : 0
    if (prefix + textWidth(chars.slice(start, cursor).join('')) + 1 <= width) break
    start += 1
  }
  return start
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value))
}

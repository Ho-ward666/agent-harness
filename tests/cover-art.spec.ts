import assert from 'node:assert/strict'
import test from 'node:test'
import {
  COVER_PALETTE,
  COVER_PIXELS,
  COVER_WIDTH,
  pixelRuns,
} from '../src/tui/cover-art.js'

test('cover grid keeps a fixed width and uses only palette characters', () => {
  assert.equal(COVER_PIXELS.length % 2, 0)
  for (const row of COVER_PIXELS) {
    assert.equal(row.length, COVER_WIDTH)
    for (const char of row) {
      assert.ok(char === ' ' || char in COVER_PALETTE, `unknown pixel: ${char}`)
    }
  }
})

test('pixelRuns merges same-colored cells and keeps two-row colors', () => {
  assert.deepEqual(pixelRuns('yy  ', '    '), [
    { text: '▀▀', fg: COVER_PALETTE.y },
    { text: '  ' },
  ])
  assert.deepEqual(pixelRuns(' y  ', ' g  '), [
    { text: ' ' },
    { text: '▀', fg: COVER_PALETTE.y, bg: COVER_PALETTE.g },
    { text: '  ' },
  ])
  assert.deepEqual(pixelRuns('    ', ' h  '), [
    { text: ' ' },
    { text: '▄', fg: COVER_PALETTE.h },
    { text: '  ' },
  ])
})

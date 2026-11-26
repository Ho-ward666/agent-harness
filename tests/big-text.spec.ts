import assert from 'node:assert/strict'
import test from 'node:test'
import { renderBigText } from '../src/tui/big-text.js'
import { COVER_PIXELS, resizePixels } from '../src/tui/cover-art.js'

test('renderBigText draws NAIWA-NEWS as five block rows', () => {
  const { rows, width } = renderBigText('NAIWA-NEWS')

  assert.equal(rows.length, 5)
  assert.equal(width, 59)
  assert.ok(rows.every((row) => row.length <= width))
  assert.ok(rows.every((row) => row.length > 0))
  assert.match(rows[0] ?? '', /█|#/)
})

test('resizePixels keeps the mascot readable at header sizes', () => {
  for (const width of [20, 24, 32]) {
    const pixels = resizePixels(COVER_PIXELS, width)
    assert.equal(pixels[0]?.length, width)
    assert.equal(pixels.length % 2, 0)
    assert.ok(pixels.some((row) => row.includes('g')), 'eyes should survive downscaling')
    assert.ok(pixels.some((row) => row.includes('#')), 'outline should survive downscaling')
  }
})

import assert from 'node:assert/strict'
import test from 'node:test'
import { cursorFromColumn, textWidth, windowFor } from '../src/tui/input-cursor.js'
import { parseMouseClick } from '../src/tui/mouse.js'

test('textWidth counts CJK as two columns', () => {
  assert.equal(textWidth('奶蛙ab'), 6)
  assert.equal(textWidth(''), 0)
})

test('windowFor keeps the cursor visible and exposes the character under it', () => {
  const middle = windowFor('奶蛙ab', 2, 20)
  assert.deepEqual(middle, { prefix: false, before: '奶蛙', at: 'a', after: 'b' })

  const scrolled = windowFor('1234567890', 10, 5)
  assert.equal(scrolled.prefix, true)
  assert.equal(scrolled.at, ' ')
  assert.ok(scrolled.before.endsWith('0'))
})

test('cursorFromColumn maps clicks to character boundaries', () => {
  assert.equal(cursorFromColumn('奶蛙ab', 4, 0, 20), 0)
  assert.equal(cursorFromColumn('奶蛙ab', 4, 1, 20), 0)
  assert.equal(cursorFromColumn('奶蛙ab', 4, 2, 20), 1)
  assert.equal(cursorFromColumn('奶蛙ab', 4, 4, 20), 2)
  assert.equal(cursorFromColumn('奶蛙ab', 4, 5, 20), 3)
  assert.equal(cursorFromColumn('奶蛙ab', 4, 99, 20), 4)
})

test('parseMouseClick accepts left presses and ignores other buttons', () => {
  assert.deepEqual(parseMouseClick('\x1b[<0;12;30M'), { x: 12, y: 30 })
  assert.equal(parseMouseClick('\x1b[<0;12;30m'), undefined)
  assert.equal(parseMouseClick('\x1b[<2;12;30M'), undefined)
  assert.equal(parseMouseClick('\x1b[<64;12;30M'), undefined)
})

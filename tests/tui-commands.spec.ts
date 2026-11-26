import assert from 'node:assert/strict'
import test from 'node:test'
import { parseCommand } from '../src/tui/commands.js'

test('parseCommand maps TUI input to typed commands', () => {
  assert.deepEqual(parseCommand('/help'), { kind: 'help' })
  assert.deepEqual(parseCommand('/cover'), { kind: 'cover' })
  assert.deepEqual(parseCommand('/home'), { kind: 'home' })
  assert.deepEqual(parseCommand('/model'), { kind: 'model' })
  assert.deepEqual(parseCommand('/model glm-5.3'), { kind: 'model', name: 'glm-5.3' })
  assert.deepEqual(parseCommand('/sources'), { kind: 'sources' })
  assert.deepEqual(parseCommand('/news --since 48h --topic chips'), {
    kind: 'news',
    sinceHours: 48,
    topic: 'chips',
  })
  assert.deepEqual(parseCommand('/news --since 2d'), { kind: 'news', sinceHours: 48 })
  assert.deepEqual(parseCommand('/news'), { kind: 'news' })
  assert.deepEqual(parseCommand('/brief finance'), { kind: 'brief', field: 'finance' })
  assert.deepEqual(parseCommand('/brief unknown'), { kind: 'brief' })
  assert.deepEqual(parseCommand('/open 3'), { kind: 'open', index: 2 })
  assert.deepEqual(parseCommand('/open nope'), { kind: 'open' })
  assert.deepEqual(parseCommand('/refresh ai'), { kind: 'refresh', target: 'ai' })
  assert.deepEqual(parseCommand('/refresh'), { kind: 'refresh' })
  assert.deepEqual(parseCommand('/cancel'), { kind: 'cancel' })
  assert.deepEqual(parseCommand('/quit'), { kind: 'quit' })
  assert.deepEqual(parseCommand('/nope'), { kind: 'unknown', name: '/nope' })
  assert.deepEqual(parseCommand('今天 AI 有什么变化'), { kind: 'ask', text: '今天 AI 有什么变化' })
})

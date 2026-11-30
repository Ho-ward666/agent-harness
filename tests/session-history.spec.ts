import assert from 'node:assert/strict'
import test from 'node:test'
import { Session } from '../src/core/session/index.js'

test('session history clips oversized tool results', () => {
  const session = new Session('history')
  session.append({
    type: 'tool/result',
    result: {
      callId: 'call-1',
      name: 'web_fetch',
      content: 'x'.repeat(4_000),
      isError: false,
    },
  })

  const message = session.deriveMessages()[0]
  assert.equal(message?.role, 'tool')
  assert.match(message?.content ?? '', /^\[web_fetch\]\n/)
  assert.match(message?.content ?? '', /…$/)
  assert.ok((message?.content.length ?? 0) < 3_100)
})

import assert from 'node:assert/strict'
import test from 'node:test'
import { Session } from '../src/core/session/index.js'
import { buildTrace, formatResult, parseArgs } from '../src/bench/protocol.js'

test('bench agent parses the fixed Runner arguments', () => {
  assert.deepEqual(
    parseArgs(['--baseurl', 'https://example.com/v1', '--key', 'secret', 'prompt', '你好']),
    { baseUrl: 'https://example.com/v1', apiKey: 'secret', prompt: '你好' },
  )
})

test('bench agent rejects malformed Runner arguments', () => {
  assert.throws(
    () => parseArgs(['--key', 'secret', '--baseurl', 'https://example.com/v1', 'prompt', '你好']),
    /Usage/,
  )
})

test('bench result uses the hb_result block', () => {
  assert.equal(formatResult({
    answer: '42',
    outputs: [],
    trace: '/tmp/trace.jsonl',
  }), `<hb_result>
{
  "answer": "42",
  "outputs": [],
  "trace": "/tmp/trace.jsonl"
}
</hb_result>`)
})

test('bench trace pairs tool calls with results and renumbers seq', () => {
  const session = new Session('trace-test')
  session.append({ type: 'turn/start', turn: 1 })
  session.append({
    type: 'user/message',
    message: { id: 'u1', role: 'user', content: '问题', createdAt: Date.now() },
  })
  session.append({
    type: 'assistant/message',
    message: { id: 'a1', role: 'assistant', content: '', createdAt: Date.now() },
  })
  session.append({
    type: 'tool/call',
    call: { id: 'c1', name: 'web_search', arguments: { query: '关键词' } },
  })
  session.append({
    type: 'tool/result',
    result: { callId: 'c1', name: 'web_search', content: '结果', isError: false },
  })

  assert.deepEqual(buildTrace(session).map((record) => [record.seq, record.role]), [
    [0, 'user'],
    [1, 'assistant'],
    [2, 'tool'],
  ])
  assert.deepEqual(buildTrace(session)[2]?.arguments, { query: '关键词' })
})

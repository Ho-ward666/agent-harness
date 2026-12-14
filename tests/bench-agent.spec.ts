import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { connect } from 'node:net'
import test from 'node:test'
import type { LlmAdapter } from '../src/core/llm/index.js'
import { Session } from '../src/core/session/index.js'
import { createBenchFetch } from '../src/bench/proxy.js'
import { buildTrace, formatResult, parseArgs } from '../src/bench/protocol.js'
import { retryFetch } from '../src/bench/retry.js'
import { verifyAnswer } from '../src/bench/verify.js'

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

test('bench proxy routes model fetch through the inspection proxy', async () => {
  let seenPath = ''
  const target = createServer((request, response) => {
    seenPath = request.url ?? ''
    response.end('proxied')
  })
  await new Promise<void>((resolve) => target.listen(0, '127.0.0.1', resolve))
  const targetAddress = target.address()
  assert.ok(targetAddress && typeof targetAddress === 'object')

  let connects = 0
  const proxy = createServer()
  proxy.on('connect', (_request, clientSocket, head) => {
    connects += 1
    const upstream = connect(targetAddress.port, '127.0.0.1', () => {
      clientSocket.write('HTTP/1.1 200 Connection Established\r\n\r\n')
      if (head.length > 0) upstream.write(head)
      upstream.pipe(clientSocket)
      clientSocket.pipe(upstream)
    })
    upstream.on('error', () => clientSocket.destroy())
  })
  await new Promise<void>((resolve) => proxy.listen(0, '127.0.0.1', resolve))
  const proxyAddress = proxy.address()
  assert.ok(proxyAddress && typeof proxyAddress === 'object')

  try {
    const benchFetch = createBenchFetch({ HTTP_PROXY: `http://127.0.0.1:${proxyAddress.port}` })
    const response = await benchFetch('http://bench.invalid/data', { signal: AbortSignal.timeout(5_000) })
    assert.equal(await response.text(), 'proxied')
    assert.equal(seenPath, '/data')
    assert.equal(connects, 1)
  } finally {
    proxy.closeAllConnections()
    target.closeAllConnections()
    await Promise.all([
      new Promise<void>((resolve) => proxy.close(() => resolve())),
      new Promise<void>((resolve) => target.close(() => resolve())),
    ])
  }
})

test('bench model fetch retries transient gateway errors', async () => {
  let calls = 0
  const server = createServer((_request, response) => {
    calls += 1
    response.writeHead(calls < 3 ? 502 : 200)
    response.end(calls < 3 ? 'bad gateway' : 'ok')
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  assert.ok(address && typeof address === 'object')

  try {
    const response = await retryFetch(fetch)(
      `http://127.0.0.1:${address.port}/chat/completions`,
      { method: 'POST', body: '{}' },
    )
    assert.equal(response.status, 200)
    assert.equal(await response.text(), 'ok')
    assert.equal(calls, 3)
  } finally {
    server.closeAllConnections()
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
})

test('bench verifier reconciles the draft with collected evidence', async () => {
  const session = new Session('verify-test')
  session.append({
    type: 'tool/result',
    result: { callId: 'c1', name: 'web_search', content: '证据', isError: false },
  })
  let seen = ''
  const llm: LlmAdapter = {
    complete(request) {
      seen = request.messages[0]?.content ?? ''
      return { text: '2024' }
    },
  }

  assert.equal(await verifyAnswer(llm, session, '题目', '草稿'), '2024')
  assert.match(seen, /草稿答案：\n草稿/)
})

test('bench verifier keeps the draft when there is no evidence', async () => {
  const llm: LlmAdapter = {
    complete() {
      throw new Error('should not call the model')
    },
  }
  assert.equal(await verifyAnswer(llm, new Session('empty'), '题目', '草稿'), '草稿')
})

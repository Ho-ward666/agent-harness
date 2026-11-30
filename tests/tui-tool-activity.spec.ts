import assert from 'node:assert/strict'
import test from 'node:test'
import {
  describeToolCall,
  describeToolResult,
  formatToolActivity,
} from '../src/tui/tool-activity.js'

test('describeToolCall renders arguments on one line', () => {
  assert.equal(
    describeToolCall('web_search', { query: 'agent harness', limit: 5 }),
    'query="agent harness" limit=5',
  )
})

test('describeToolResult summarizes search backends and page fetches', () => {
  const search = describeToolResult('web_search', JSON.stringify({
    results: [{ title: 'A' }, { title: 'B' }],
    backends: [
      { name: 'bing', status: 'ok' },
      { name: 'sogou', status: 'failed' },
    ],
  }), false)
  assert.match(search, /2 条结果/)
  assert.match(search, /bing ✓/)
  assert.match(search, /sogou ✗/)

  const page = describeToolResult('web_fetch', JSON.stringify({
    url: 'https://example.com/a',
    title: 'Example page',
    text: 'x'.repeat(120),
  }), false)
  assert.match(page, /Example page · 120 字符/)
})

test('tool activity lines disclose calls and failures', () => {
  assert.equal(
    formatToolActivity({ phase: 'call', name: 'web_fetch', detail: 'url="https://a"' }),
    '→ web_fetch · url="https://a"',
  )
  assert.equal(
    formatToolActivity({ phase: 'result', name: 'web_fetch', detail: '失败：timeout', failed: true }),
    '✗ web_fetch · 失败：timeout',
  )
})

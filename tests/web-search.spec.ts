import assert from 'node:assert/strict'
import test from 'node:test'
import { Scope } from '../src/core/scope/index.js'
import { ToolRegistry } from '../src/core/tools/index.js'
import { WebSearchPlugin, WebSearchService } from '../src/plugin/web-search/index.js'
import type { WebSearchProvider, WebSearchResult } from '../src/plugin/web-search/index.js'
import { parseResults as parseBilibili } from '../src/plugin/web-search/bilibili.js'
import { SerperSearchProvider, parseResults as parseSerper } from '../src/plugin/web-search/serper.js'

test('WebSearchPlugin registers and executes a scoped web_search tool', async () => {
  const provider: WebSearchProvider = {
    name: 'test',
    async search(request) {
      assert.equal(request.query, 'agent harness')
      assert.equal(request.limit, 3)
      return [
        {
          title: 'Agent Harness',
          url: 'https://example.com/agent-harness',
          snippet: 'A minimal agent framework.',
        },
      ]
    },
  }

  const tools = new ToolRegistry()
  const scope = new Scope()
  const plugin = new WebSearchPlugin({ provider })
  plugin.install(tools, scope)

  assert.deepEqual(tools.schemas(scope).map((tool) => tool.name), ['web_search'])

  const result = await tools.execute({
    id: 'call-1',
    name: 'web_search',
    arguments: { query: 'agent harness', limit: 3 },
  }, {
    scope,
    signal: new AbortController().signal,
  })

  assert.equal(result.isError, false)
  assert.match(result.content, /https:\/\/example\.com\/agent-harness/)

  await scope.dispose()
  assert.equal(tools.get('web_search', scope), undefined)
})

function provider(name: string, results: readonly WebSearchResult[], fail = false): WebSearchProvider {
  return {
    name,
    async search() {
      if (fail) throw new Error(`${name} is down`)
      return results
    },
  }
}

test('WebSearchService fuses rankings and deduplicates URLs across backends', async () => {
  const service = new WebSearchService([
    provider('one', [
      { title: 'A', url: 'https://a.example/x', snippet: 'a' },
      { title: 'B', url: 'https://b.example/y', snippet: 'b' },
    ]),
    provider('two', [
      { title: 'B', url: 'https://b.example/y?utm_source=feed', snippet: 'b from two' },
      { title: 'C', url: 'https://c.example/z', snippet: 'c' },
    ]),
  ])

  const report = await service.search('fusion', { limit: 5 })

  assert.deepEqual(report.results.map((result) => result.url), [
    'https://b.example/y',
    'https://a.example/x',
    'https://c.example/z',
  ])
  assert.deepEqual(report.results[0]?.backends, ['one', 'two'])
  assert.match(report.results[0]?.snippet ?? '', /from two/)
  assert.deepEqual(report.backends.map((backend) => [backend.name, backend.status]), [
    ['one', 'ok'],
    ['two', 'ok'],
  ])
})

test('WebSearchService keeps partial results when one backend fails', async () => {
  const service = new WebSearchService([
    provider('ok', [{ title: 'A', url: 'https://a.example', snippet: 'a' }]),
    provider('down', [], true),
  ])

  const report = await service.search('partial')

  assert.equal(report.results.length, 1)
  assert.equal(report.backends.find((backend) => backend.name === 'down')?.status, 'failed')
  assert.match(report.backends.find((backend) => backend.name === 'down')?.error ?? '', /down/)
})

test('web_search turns the site argument into a site: filter', async () => {
  let seen = ''
  const tools = new ToolRegistry()
  const scope = new Scope()
  new WebSearchPlugin({
    provider: {
      name: 'capture',
      async search(request) {
        seen = request.query
        return []
      },
    },
  }).install(tools, scope)

  try {
    const result = await tools.execute({
      id: 'call-site',
      name: 'web_search',
      arguments: { query: '大结果', site: 'zhihu.com', limit: 3 },
    }, { scope, signal: new AbortController().signal })

    assert.equal(result.isError, false)
    assert.equal(seen, '大结果 site:zhihu.com')
  } finally {
    await scope.dispose()
  }
})

test('web_search retries with the exact phrase when primary results are dictionary noise', async () => {
  const queries: string[] = []
  const tools = new ToolRegistry()
  const scope = new Scope()
  new WebSearchPlugin({
    provider: {
      name: 'capture',
      async search(request) {
        queries.push(request.query)
        if (request.query === 'site:zhihu.com 大结果') {
          return [{
            title: '大结果是什么梗',
            url: 'https://zhuanlan.zhihu.com/p/1',
            snippet: 'nightclub slang',
          }]
        }
        return Array.from({ length: 5 }, (_, index) => ({
          title: `大 ${index}`,
          url: `https://baike.baidu.com/item/${index}`,
          snippet: 'dictionary',
        }))
      },
    },
  }).install(tools, scope)

  try {
    const result = await tools.execute({
      id: 'call-fallback',
      name: 'web_search',
      arguments: { query: '"大结果" 梗 出处', site: 'zhihu.com', limit: 5 },
    }, { scope, signal: new AbortController().signal })

    assert.equal(result.isError, false)
    assert.deepEqual(queries, [
      '"大结果" 梗 出处 site:zhihu.com',
      'site:zhihu.com 大结果',
    ])
    assert.match(result.content, /zhuanlan\.zhihu\.com/)
  } finally {
    await scope.dispose()
  }
})

test('web_search falls back to the leading term when added words ruin recall', async () => {
  const queries: string[] = []
  const tools = new ToolRegistry()
  const scope = new Scope()
  new WebSearchPlugin({
    provider: {
      name: 'capture',
      async search(request) {
        queries.push(request.query)
        if (request.query === '大结果') {
          return [{
            title: '大结果是什么梗',
            url: 'https://zhuanlan.zhihu.com/p/1',
            snippet: 'nightclub slang',
          }]
        }
        return Array.from({ length: 5 }, (_, index) => ({
          title: `大 ${index}`,
          url: `https://baike.baidu.com/item/${index}`,
          snippet: 'dictionary',
        }))
      },
    },
  }).install(tools, scope)

  try {
    const result = await tools.execute({
      id: 'call-fallback-2',
      name: 'web_search',
      arguments: { query: '大结果 梗 出处', limit: 5 },
    }, { scope, signal: new AbortController().signal })

    assert.equal(result.isError, false)
    assert.deepEqual(queries, ['大结果 梗 出处', '大结果'])
    assert.match(result.content, /zhuanlan\.zhihu\.com/)
  } finally {
    await scope.dispose()
  }
})

test('WebSearchService caches identical queries for ten minutes', async () => {
  let calls = 0
  const service = new WebSearchService([{
    name: 'count',
    async search() {
      calls += 1
      return [{ title: 'A', url: 'https://a.example', snippet: 'a' }]
    },
  }])

  const first = await service.search('cache me')
  const second = await service.search('cache me')

  assert.equal(calls, 1)
  assert.equal(first.cached, undefined)
  assert.equal(second.cached, true)
  assert.deepEqual(second.results, first.results)
})

test('Bilibili search results expose video titles and links', () => {
  const results = parseBilibili(`
    <div class="bili-video-card">
      <a href="//www.bilibili.com/video/BV1w4421A7n6/">
        <h3 class="bili-video-card__info--tit" title="想你了，牢大冰红茶">想你了，牢大冰红茶</h3>
      </a>
      <span class="bili-video-card__info--author">土夹子</span>
      <span class="bili-video-card__info--date">2024年2月4日</span>
    </div>
  `)

  assert.deepEqual(results, [{
    title: '想你了，牢大冰红茶',
    url: 'https://www.bilibili.com/video/BV1w4421A7n6/',
    snippet: '土夹子 · 2024年2月4日',
  }])
})

test('Serper search sends the API key and parses organic results', async () => {
  const originalFetch = globalThis.fetch
  let seenUrl = ''
  let seenInit: RequestInit | undefined
  globalThis.fetch = (async (input, init) => {
    seenUrl = String(input)
    seenInit = init
    return new Response(JSON.stringify({
      organic: [
        { title: 'Agent Harness', link: 'https://example.com/a', snippet: 'first' },
        { title: 'Ignored', snippet: 'missing link' },
        { title: 'Second', link: 'https://example.com/b', snippet: 'second' },
      ],
    }), { status: 200 })
  }) as typeof fetch

  try {
    const provider = new SerperSearchProvider({ apiKey: 'test-key' })
    const results = await provider.search({ query: 'agent harness', limit: 2 })

    assert.equal(seenUrl, 'https://google.serper.dev/search')
    assert.equal((seenInit?.headers as Record<string, string>)['x-api-key'], 'test-key')
    assert.deepEqual(JSON.parse(String(seenInit?.body)), { q: 'agent harness', num: 2 })
    assert.deepEqual(results, [
      { title: 'Agent Harness', url: 'https://example.com/a', snippet: 'first' },
      { title: 'Second', url: 'https://example.com/b', snippet: 'second' },
    ])
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('Serper search rejects calls without an API key', async () => {
  const provider = new SerperSearchProvider({ apiKey: ' ' })
  await assert.rejects(
    provider.search({ query: 'agent harness', limit: 2 }),
    /SERPER_API_KEY/,
  )
})

test('Serper parser keeps only results with titles and links', () => {
  assert.deepEqual(parseSerper({
    organic: [
      { title: 'A', link: 'https://a.example', snippet: 'a' },
      { title: 'No link' },
      { link: 'https://no-title.example' },
    ],
  }), [{ title: 'A', url: 'https://a.example', snippet: 'a' }])
})

test('web_search compact mode rejects duplicate queries', async () => {
  let calls = 0
  const tools = new ToolRegistry()
  const scope = new Scope()
  new WebSearchPlugin({
    provider: {
      name: 'capture',
      async search(request) {
        calls += 1
        assert.equal(request.limit, 5)
        return [{ title: 'A', url: 'https://a.example', snippet: 'a' }]
      },
    },
    rejectDuplicates: true,
    compact: true,
    defaultLimit: 5,
    maxLimit: 5,
  }).install(tools, scope)

  const context = { scope, signal: new AbortController().signal }
  try {
    const first = await tools.execute({
      id: 'compact-1',
      name: 'web_search',
      arguments: { query: 'same query', limit: 10 },
    }, context)
    const firstPayload = JSON.parse(first.content) as { results: { score?: number }[] }
    assert.equal(firstPayload.results[0]?.score, undefined)
    const callsAfterFirst = calls

    const second = await tools.execute({
      id: 'compact-2',
      name: 'web_search',
      arguments: { query: 'same query' },
    }, context)
    assert.equal((JSON.parse(second.content) as { duplicate?: boolean }).duplicate, true)
    assert.equal(calls, callsAfterFirst)
  } finally {
    await scope.dispose()
  }
})

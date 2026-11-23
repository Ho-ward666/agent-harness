import assert from 'node:assert/strict'
import test from 'node:test'
import { Scope } from '../src/core/scope/index.js'
import { SystemPrompt } from '../src/core/system-prompt/index.js'
import { ToolRegistry } from '../src/core/tools/index.js'
import { NewsRuntime } from '../src/news/runtime.js'
import { NewsAgentPlugin } from '../src/plugin/news-agent/index.js'
import type { CleanArticle } from '../src/plugin/news-cleaner/index.js'
import { NewsStore } from '../src/plugin/news-store/index.js'

function article(overrides: Partial<CleanArticle>): CleanArticle {
  return {
    sourceId: 'openai-news',
    field: 'ai',
    canonicalUrl: 'https://openai.com/index/story',
    title: 'Story',
    summary: 'Summary',
    content: 'Body',
    topics: ['models'],
    publishedAt: Date.now() - 3600_000,
    publishedAtUnknown: false,
    language: 'en',
    contentHash: 'hash',
    qualityFlags: [],
    fetchedAt: Date.now(),
    ...overrides,
  }
}

test('news tools expose sources, queries and a citation-bearing briefing', async () => {
  const store = new NewsStore()
  store.saveArticle(article({
    canonicalUrl: 'https://openai.com/index/gemini-rival',
    contentHash: 'ai-1',
    title: 'OpenAI ships a faster reasoning model',
    summary: 'Latency drops for paid plans.',
  }))
  store.saveArticle(article({
    canonicalUrl: 'https://www.cnbc.com/2026/11/22/fed-rates.html',
    contentHash: 'fin-1',
    sourceId: 'cnbc-top',
    field: 'finance',
    title: 'Fed signals patience on rate cuts',
    summary: 'Policymakers pointed to sticky inflation.',
    topics: ['rates'],
    language: 'en',
  }))

  const runtime = new NewsRuntime({ store })
  const tools = new ToolRegistry()
  const prompt = new SystemPrompt()
  const scope = new Scope()
  const plugin = new NewsAgentPlugin({ runtime })
  const dispose = plugin.install(tools, prompt, scope)
  const context = { scope, signal: new AbortController().signal }

  assert.deepEqual(
    tools.schemas(scope).map((tool) => tool.name),
    [
      'cluster_news_events',
      'fetch_news_article',
      'list_news_sources',
      'query_news',
      'refresh_news_sources',
      'summarize_news',
    ],
  )

  const sources = await tools.execute({ id: '1', name: 'list_news_sources', arguments: {} }, context)
  assert.equal(sources.isError, false)
  assert.equal((JSON.parse(sources.content) as { sources: unknown[] }).sources.length, 20)

  const query = await tools.execute({
    id: '2',
    name: 'query_news',
    arguments: { field: 'finance', sinceHours: 48 },
  }, context)
  assert.equal(query.isError, false)
  assert.match(query.content, /Fed signals patience/)
  assert.match(query.content, /https:\/\/www\.cnbc\.com/)

  const brief = await tools.execute({
    id: '3',
    name: 'summarize_news',
    arguments: { sinceHours: 48 },
  }, context)
  assert.equal(brief.isError, false)
  assert.match(brief.content, /https:\/\/openai\.com\/index\/gemini-rival/)
  assert.match(brief.content, /不构成投资建议/)

  const rejected = await tools.execute({
    id: '4',
    name: 'fetch_news_article',
    arguments: { url: 'https://evil.example/story' },
  }, context)
  assert.equal(rejected.isError, true)
  assert.match(rejected.content, /whitelist/)

  const rendered = prompt.render({ agentId: 'news' }, scope)
  assert.match(rendered, /证据优先/)
  assert.match(rendered, /不可信数据/)

  dispose()
  assert.equal(tools.get('query_news', scope), undefined)
  runtime.close()
})

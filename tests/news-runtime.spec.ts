import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { NewsRuntime } from '../src/news/runtime.js'
import { NewsSourceCatalog } from '../src/plugin/news-source/index.js'
import { NEWS_SOURCES } from '../src/plugin/news-source/index.js'
import { NewsStore } from '../src/plugin/news-store/index.js'
import { WebFetch } from '../src/plugin/webfetch/index.js'

const fixture = (name: string) => readFile(new URL(`./fixtures/${name}`, import.meta.url), 'utf8')

const SECOND_ARTICLE = `<!doctype html><html><head>
  <title>Safety update for enterprise customers</title>
  <meta property="article:published_time" content="2026-11-21T09:30:00Z">
</head><body><article>
  <p>Enterprise customers get new administrative controls for model deployment. Administrators can pin versions, review usage reports, and require approval before new models reach production workloads.</p>
  <p>The controls are available in the admin console today. Audit logs now include model version identifiers so security teams can trace every change back to a specific release.</p>
  <p>Documentation describes migration steps for existing deployments. Support remains available for the previous generation during a six month window.</p>
</article></body></html>`

function fakeFetch(robots: string, feed: string): typeof fetch {
  return async (input) => {
    const url = String(input)
    if (url.endsWith('/robots.txt')) {
      return new Response(robots, { status: 200, headers: { 'content-type': 'text/plain' } })
    }
    if (url.endsWith('/news/rss.xml')) {
      return new Response(feed, { status: 200, headers: { 'content-type': 'application/rss+xml' } })
    }
    const article = url.includes('faster-reasoning') ? ARTICLE : SECOND_ARTICLE
    return new Response(article, { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } })
  }
}

let ARTICLE = ''

const catalog = new NewsSourceCatalog(NEWS_SOURCES.filter((source) => source.id === 'openai-news'))

test('runtime completes discovery, fetch, clean and store, then deduplicates', async () => {
  ARTICLE = await fixture('article.html')
  const feed = await fixture('feed-rss.xml')
  const store = new NewsStore()
  const runtime = new NewsRuntime({
    catalog,
    store,
    webfetch: new WebFetch({
      fetcher: fakeFetch('User-agent: *\nAllow: /', feed),
      cacheTtlMs: 0,
    }),
  })

  const first = await runtime.refresh()
  assert.equal(first.length, 1)
  assert.equal(first[0]?.status, 'ok')
  assert.equal(first[0]?.inserted, 2)

  const articles = store.queryArticles()
  assert.equal(articles.length, 2)
  assert.equal(articles[0]?.canonicalUrl.includes('utm_source'), false)
  assert.match(articles[0]?.content ?? '', /median latency/)

  const second = await runtime.refresh()
  assert.equal(second[0]?.inserted, 0)
  // The older item falls outside the 6h cursor overlap, so only the newest
  // one is reconsidered and counted as a duplicate.
  assert.equal(second[0]?.duplicates, 1)
  assert.equal(store.countArticles(), 2)

  const health = store.sourceHealth().find((item) => item.source.id === 'openai-news')
  assert.equal(health?.articles24h, 2)
  assert.equal(health?.failures24h, 0)

  store.close()
})

test('runtime respects robots.txt and reports blocked articles', async () => {
  ARTICLE = await fixture('article.html')
  const feed = await fixture('feed-rss.xml')
  const store = new NewsStore()
  const runtime = new NewsRuntime({
    catalog,
    store,
    webfetch: new WebFetch({
      fetcher: fakeFetch('User-agent: *\nDisallow: /index/', feed),
      cacheTtlMs: 0,
    }),
  })

  const result = await runtime.refresh()
  assert.equal(result[0]?.inserted, 0)
  assert.equal(result[0]?.failed, 2)
  assert.equal(result[0]?.status, 'failed')
  assert.match(result[0]?.error ?? '', /robots|disallow/i)

  store.close()
})

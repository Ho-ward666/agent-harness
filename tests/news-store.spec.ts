import assert from 'node:assert/strict'
import test from 'node:test'
import type { CleanArticle } from '../src/plugin/news-cleaner/index.js'
import { NEWS_SOURCES } from '../src/plugin/news-source/index.js'
import { NewsStore } from '../src/plugin/news-store/index.js'

function article(overrides: Partial<CleanArticle> = {}): CleanArticle {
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
    contentHash: 'hash-1',
    qualityFlags: [],
    fetchedAt: Date.now(),
    ...overrides,
  }
}

test('saveArticle is idempotent by canonical URL and content hash', () => {
  const store = new NewsStore()
  try {
    const first = store.saveArticle(article())
    assert.equal(first.inserted, true)

    const repeated = store.saveArticle(article())
    assert.equal(repeated.inserted, false)
    assert.equal(repeated.id, first.id)

    const syndicated = store.saveArticle(article({
      canonicalUrl: 'https://another.example/story',
      sourceId: 'qbitai',
    }))
    assert.equal(syndicated.inserted, false)
    assert.equal(store.countArticles(), 1)
  } finally {
    store.close()
  }
})

test('queryArticles filters by field, topic, keyword and time', () => {
  const store = new NewsStore()
  try {
    store.saveArticle(article({ canonicalUrl: 'https://a/1', contentHash: 'h1', topics: ['chips'] }))
    store.saveArticle(article({
      canonicalUrl: 'https://a/2',
      contentHash: 'h2',
      field: 'finance',
      title: 'Fed holds rates',
      summary: 'Inflation cools',
      topics: ['rates'],
      publishedAt: Date.now() - 10 * 3600_000,
    }))

    assert.equal(store.queryArticles({ field: 'finance' }).length, 1)
    assert.equal(store.queryArticles({ topic: 'chips' }).length, 1)
    assert.equal(store.queryArticles({ keyword: 'Inflation' }).length, 1)
    assert.equal(store.queryArticles({ since: Date.now() - 2 * 3600_000 }).length, 1)
    assert.equal(store.queryArticles({ limit: 1 }).length, 1)
  } finally {
    store.close()
  }
})

test('source health aggregates fetches, failures and articles', () => {
  const store = new NewsStore()
  try {
    store.upsertSources(NEWS_SOURCES)
    store.recordFetch({ sourceId: 'openai-news', requestedUrl: 'https://openai.com/news/rss.xml', statusCode: 200, durationMs: 120 })
    store.recordFetch({
      sourceId: 'openai-news',
      requestedUrl: 'https://openai.com/index/story',
      statusCode: 403,
      durationMs: 80,
      errorCode: 'http',
    })
    store.markSourceFailure('openai-news', 'HTTP 403')
    store.saveArticle(article())

    const health = store.sourceHealth().find((item) => item.source.id === 'openai-news')
    assert.ok(health)
    assert.equal(health.fetches24h, 2)
    assert.equal(health.failures24h, 1)
    assert.equal(health.articles24h, 1)
    assert.equal(health.consecutiveFailures, 1)
    assert.equal(health.lastError, 'HTTP 403')
  } finally {
    store.close()
  }
})

test('clusterNewsEvents groups near-identical headlines across sources', () => {
  const store = new NewsStore()
  try {
    store.saveArticle(article({
      canonicalUrl: 'https://openai.com/index/gemini',
      contentHash: 'cluster-a',
      title: 'Google launches Gemini 4 Neon',
    }))
    store.saveArticle(article({
      canonicalUrl: 'https://www.theverge.com/tech/gemini',
      contentHash: 'cluster-b',
      sourceId: 'the-verge',
      field: 'tech',
      title: 'Google launches Gemini 4 Neon for developers',
    }))

    const clusters = store.clusterNewsEvents({ minSources: 2 })
    assert.equal(clusters.length, 1)
    assert.equal(clusters[0]?.sourceCount, 2)
    assert.equal(clusters[0]?.articleIds.length, 2)
  } finally {
    store.close()
  }
})

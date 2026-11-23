import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import {
  NewsCleaner,
  contentFingerprint,
  extractArticle,
  normalizeUrl,
  similarity,
} from '../src/plugin/news-cleaner/index.js'
import { NEWS_SOURCES } from '../src/plugin/news-source/index.js'

const fixture = (name: string) => readFile(new URL(`./fixtures/${name}`, import.meta.url), 'utf8')

test('normalizeUrl removes tracking parameters and fragments', () => {
  assert.equal(
    normalizeUrl('https://example.com/story/?utm_source=rss&b=2&a=1#top'),
    'https://example.com/story?a=1&b=2',
  )
  assert.equal(
    normalizeUrl('/news/item', 'https://example.com/feed.xml'),
    'https://example.com/news/item',
  )
  assert.throws(() => normalizeUrl('ftp://example.com/file'), /Unsupported URL protocol/)
})

test('extractArticle pulls title, body, author and publish time', async () => {
  const html = await fixture('article.html')
  const extracted = extractArticle(html, 'https://openai.com/index/faster-reasoning')

  assert.equal(extracted.title, 'Introducing a faster reasoning model')
  assert.equal(extracted.publishedAt, Date.parse('2026-11-22T08:00:00Z'))
  assert.match(extracted.text, /median latency/)
  assert.match(extracted.text, /safety mitigations/)
  assert.equal(extracted.paywallSuspected, false)
})

test('cleaner honours summary-only policy and flags missing dates', () => {
  const source = NEWS_SOURCES.find((candidate) => candidate.id === 'techcrunch')
  assert.ok(source)

  const cleaner = new NewsCleaner()
  assert.equal(cleaner.shouldFetchBody(source.copyrightPolicy), false)

  const article = cleaner.clean({
    source,
    item: {
      sourceId: source.id,
      field: source.field,
      url: 'https://techcrunch.com/2026/11/22/story/?utm_source=rss',
      title: '  Startups   raise  a new round ',
      summary: 'A short summary from the feed.',
    },
  })

  assert.equal(article.title, 'Startups raise a new round')
  assert.equal(article.content, '')
  assert.equal(article.canonicalUrl, 'https://techcrunch.com/2026/11/22/story')
  assert.equal(article.publishedAtUnknown, true)
  assert.deepEqual([...article.qualityFlags].sort(), ['missing-date', 'summary-only'])
})

test('fingerprints and similarity detect reprints', () => {
  const first = contentFingerprint('Fed holds rates steady as inflation cools.')
  const second = contentFingerprint('Fed   holds rates steady as inflation cools.')
  assert.equal(first, second)

  assert.ok(similarity('Fed holds rates steady', 'Fed holds rates steady, inflation cools') > 0.5)
  assert.ok(similarity('芯片出口管制收紧', '芯片出口管制进一步收紧') > 0.4)
  assert.ok(similarity('NVIDIA launches new GPU', '美联储维持利率不变') < 0.1)
})

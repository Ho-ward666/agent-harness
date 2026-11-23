import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import {
  NEWS_SOURCES,
  NewsSourceCatalog,
  parseFeed,
  parseHtmlIndex,
  parseJsonFeed,
  parseSitemap,
} from '../src/plugin/news-source/index.js'

const fixture = (name: string) => readFile(new URL(`./fixtures/${name}`, import.meta.url), 'utf8')

test('whitelist enables exactly eight priority-1 sources across three fields', () => {
  const catalog = new NewsSourceCatalog(NEWS_SOURCES)
  const enabled = catalog.enabled()

  assert.equal(enabled.length, 8)
  assert.equal(enabled.filter((source) => source.priority === 1).length, 8)
  assert.deepEqual([...new Set(enabled.map((source) => source.field))].sort(), ['ai', 'finance', 'tech'])
  assert.deepEqual(
    enabled.filter((source) => source.field === 'finance').map((source) => source.id).sort(),
    ['cnbc-top', 'wscn'],
  )
  assert.equal(catalog.list().length, 20)
})

test('parseFeed handles RSS, CDATA, tracking links and Atom entries', async () => {
  const rss = parseFeed(await fixture('feed-rss.xml'), {
    sourceId: 'openai-news',
    field: 'ai',
    baseUrl: 'https://openai.com/news/rss.xml',
  })
  assert.equal(rss.length, 2)
  assert.equal(rss[0]?.title, 'Introducing a faster reasoning model')
  assert.equal(rss[0]?.externalId, 'https://openai.com/index/faster-reasoning')
  assert.equal(rss[0]?.publishedAt, Date.parse('2026-11-22T08:00:00Z'))
  assert.match(rss[0]?.summary ?? '', /lower latency/)

  const atom = parseFeed(await fixture('feed-atom.xml'), {
    sourceId: 'the-verge',
    field: 'tech',
    baseUrl: 'https://www.theverge.com/rss/index.xml',
  })
  assert.equal(atom.length, 1)
  assert.equal(atom[0]?.url, 'https://www.theverge.com/tech/1039851/major-tech-outages')
  assert.equal(atom[0]?.externalId, 'tag:theverge.com,2026:1039851')
})

test('parseJsonFeed and parseSitemap keep only article URLs', async () => {
  const api = parseJsonFeed(await fixture('feed-api.json'), {
    sourceId: 'example-api',
    field: 'finance',
    baseUrl: 'https://example.com/api',
  })
  assert.equal(api.length, 1)
  assert.equal(api[0]?.title, 'Chipmaker reports record quarter')

  const sitemap = parseSitemap(await fixture('sitemap.xml'), 'https://www.anthropic.com/sitemap.xml')
  assert.equal(sitemap.entries.length, 3)
  assert.equal(sitemap.children.length, 0)
  assert.equal(sitemap.entries[0]?.lastmod, Date.parse('2026-11-20T10:00:00Z'))
})

test('parseHtmlIndex extracts article anchors and ignores navigation', () => {
  const html = `
    <html><body>
      <nav><a href="/">Home</a></nav>
      <main>
        <a href="/news/first-story"><time datetime="2026-11-20T08:00:00Z"></time>First story headline for readers</a>
        <a href="/news/second-story">Second story headline for readers</a>
        <a href="/news/first-story">First story headline for readers</a>
      </main>
    </body></html>`

  const items = parseHtmlIndex(html, {
    sourceId: 'example-html',
    field: 'tech',
    baseUrl: 'https://example.com/',
  })
  assert.equal(items.length, 2)
  assert.equal(items[0]?.url, 'https://example.com/news/first-story')
  assert.equal(items[0]?.publishedAt, Date.parse('2026-11-20T08:00:00Z'))
})

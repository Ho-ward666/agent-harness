import type { WebFetch } from '../webfetch/index.js'
import { parseFeed, parseJsonFeed } from './feed.js'
import { parseHtmlIndex } from './html.js'
import { parseSitemap } from './sitemap.js'
import type { DiscoveryResult, DiscoveredItem, NewsSource } from './types.js'
import { NEWS_SOURCES } from './whitelist.js'

const MAX_ITEMS = 50
const MAX_CHILD_SITEMAPS = 5

export class NewsSourceCatalog {
  private readonly sources: ReadonlyMap<string, NewsSource>

  constructor(sources: readonly NewsSource[] = NEWS_SOURCES) {
    this.sources = new Map(sources.map((source) => [source.id, source]))
  }

  list(): NewsSource[] {
    return [...this.sources.values()].sort((left, right) =>
      left.priority - right.priority || left.id.localeCompare(right.id))
  }

  enabled(): NewsSource[] {
    return this.list().filter((source) => source.enabled)
  }

  get(id: string): NewsSource | undefined {
    return this.sources.get(id)
  }

  byField(field: string): NewsSource[] {
    return this.list().filter((source) => source.field === field)
  }
}

export interface DiscoveryOptions {
  readonly signal?: AbortSignal
}

export class NewsSourceService {
  constructor(private readonly webfetch: WebFetch) {}

  async discover(source: NewsSource, options: DiscoveryOptions = {}): Promise<DiscoveryResult> {
    const response = await this.webfetch.fetch(source.url, {
      accept: acceptFor(source),
      signal: options.signal,
    })

    if (response.statusCode < 200 || response.statusCode >= 300) {
      throw new Error(`Source ${source.id} returned HTTP ${response.statusCode}`)
    }

    const context = { sourceId: source.id, field: source.field, baseUrl: response.finalUrl }
    let items: DiscoveredItem[]

    switch (source.feedType) {
      case 'rss':
        items = parseFeed(response.body, context)
        break
      case 'api':
        items = parseJsonFeed(response.body, context)
        break
      case 'sitemap':
        items = await this.discoverSitemap(source, response.finalUrl, options)
        break
      case 'html':
        items = parseHtmlIndex(response.body, context)
        break
    }

    const prefix = source.pathPrefix
    const excluded = source.excludePaths ?? []
    const filtered = items
      .filter((item) => {
        const path = new URL(item.url).pathname.replace(/\/$/, '') || '/'
        if (excluded.some((entry) => path === entry || path.startsWith(`${entry}/`))) return false
        return !prefix || path.startsWith(prefix.replace(/\/$/, '/'))
      })
      .filter(uniqueBy((item) => item.url))
      .sort((left, right) =>
        (right.lastModified ?? right.publishedAt ?? 0) - (left.lastModified ?? left.publishedAt ?? 0))
      .slice(0, MAX_ITEMS)

    return {
      sourceId: source.id,
      items: filtered,
      fetchedAt: response.fetchedAt,
      finalUrl: response.finalUrl,
      statusCode: response.statusCode,
      contentType: response.contentType,
      durationMs: response.durationMs,
      cacheHit: response.cacheHit,
    }
  }

  private async discoverSitemap(
    source: NewsSource,
    url: string,
    options: DiscoveryOptions,
  ): Promise<DiscoveredItem[]> {
    const response = await this.webfetch.fetch(url, { signal: options.signal })
    const document = parseSitemap(response.body, url)
    const entries = [...document.entries]

    for (const child of document.children.slice(0, MAX_CHILD_SITEMAPS)) {
      const nested = await this.webfetch.fetch(child, { signal: options.signal })
      entries.push(...parseSitemap(nested.body, child).entries)
    }

    return entries.map((entry) => ({
      sourceId: source.id,
      field: source.field,
      url: entry.url,
      title: titleFromUrl(entry.url),
      ...(entry.lastmod ? { lastModified: entry.lastmod } : {}),
    }))
  }
}

function acceptFor(source: NewsSource): string {
  if (source.feedType === 'api') return 'application/json'
  if (source.feedType === 'html') return 'text/html'
  return 'application/rss+xml, application/atom+xml, application/xml, text/xml'
}

function titleFromUrl(url: string): string {
  const path = new URL(url).pathname.split('/').filter(Boolean).at(-1) ?? ''
  return path.replace(/\.\w+$/, '').split('-').join(' ')
}

function uniqueBy<T>(key: (value: T) => string): (value: T) => boolean {
  const seen = new Set<string>()
  return (value) => {
    const id = key(value)
    if (seen.has(id)) return false
    seen.add(id)
    return true
  }
}

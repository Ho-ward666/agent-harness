import type { CleanArticle } from '../plugin/news-cleaner/index.js'
import { NewsCleaner, isSameSite, normalizeUrl } from '../plugin/news-cleaner/index.js'
import { NEWS_SOURCES, NewsSourceCatalog, NewsSourceService } from '../plugin/news-source/index.js'
import type { DiscoveredItem, NewsField, NewsSource } from '../plugin/news-source/index.js'
import { NewsStore } from '../plugin/news-store/index.js'
import type { StoreOptions } from '../plugin/news-store/index.js'
import { WebFetch, WebFetchError } from '../plugin/webfetch/index.js'
import type { WebFetchResponse } from '../plugin/webfetch/index.js'

export type RefreshStatus = 'ok' | 'partial' | 'failed'

export interface SourceRefreshResult {
  readonly sourceId: string
  readonly name: string
  readonly field: NewsField
  readonly status: RefreshStatus
  readonly discovered: number
  readonly inserted: number
  readonly duplicates: number
  readonly skipped: number
  readonly failed: number
  readonly durationMs: number
  readonly error?: string
}

export type NewsEvent =
  | { readonly type: 'source/start'; readonly sourceId: string; readonly name: string }
  | { readonly type: 'source/end'; readonly result: SourceRefreshResult }
  | { readonly type: 'article/saved'; readonly article: CleanArticle; readonly id: string }
  | { readonly type: 'article/skipped'; readonly url: string; readonly reason: string }
  | { readonly type: 'source/error'; readonly sourceId: string; readonly message: string }

export interface NewsRuntimeOptions {
  readonly catalog?: NewsSourceCatalog
  readonly webfetch?: WebFetch
  readonly cleaner?: NewsCleaner
  readonly store?: NewsStore
  readonly storeOptions?: StoreOptions
  readonly maxItemsPerSource?: number
  /** Hard ceiling for one refresh call, default 10 minutes. */
  readonly globalTimeoutMs?: number
  readonly onEvent?: (event: NewsEvent) => void
}

const CURSOR_OVERLAP_MS = 6 * 60 * 60_000

/**
 * Discovery -> Web Fetch -> Clean -> Dedupe -> SQLite. One source failing
 * never aborts the others.
 */
export class NewsRuntime {
  readonly catalog: NewsSourceCatalog
  readonly store: NewsStore

  private readonly webfetch: WebFetch
  private readonly cleaner: NewsCleaner
  private readonly discovery: NewsSourceService
  private readonly maxItems: number
  private readonly globalTimeoutMs: number
  private readonly onEvent: (event: NewsEvent) => void

  constructor(options: NewsRuntimeOptions = {}) {
    this.catalog = options.catalog ?? new NewsSourceCatalog(NEWS_SOURCES)
    this.webfetch = options.webfetch ?? new WebFetch()
    this.cleaner = options.cleaner ?? new NewsCleaner()
    this.store = options.store ?? new NewsStore(options.storeOptions)
    this.discovery = new NewsSourceService(this.webfetch)
    this.maxItems = options.maxItemsPerSource ?? 20
    this.globalTimeoutMs = options.globalTimeoutMs ?? 10 * 60_000
    this.onEvent = options.onEvent ?? (() => undefined)

    this.store.upsertSources(this.catalog.list())
  }

  close(): void {
    this.store.close()
  }

  async refresh(targets?: readonly string[], signal?: AbortSignal): Promise<SourceRefreshResult[]> {
    const sources = this.resolveSources(targets)
    const combined = AbortSignal.any([
      ...(signal ? [signal] : []),
      AbortSignal.timeout(this.globalTimeoutMs),
    ])
    return mapLimit(sources, 3, (source) => this.refreshSource(source, combined))
  }

  async refreshOne(sourceId: string, signal?: AbortSignal): Promise<SourceRefreshResult> {
    const source = this.catalog.get(sourceId)
    if (!source) throw new Error(`Unknown source: ${sourceId}`)
    return this.refreshSource(source, signal)
  }

  /** Manually ingest one whitelisted article URL, used by the agent tool. */
  async ingestUrl(sourceId: string, url: string, signal?: AbortSignal): Promise<{ article: CleanArticle; id: string }> {
    const source = this.catalog.get(sourceId)
    if (!source) throw new Error(`Unknown source: ${sourceId}`)

    const canonical = normalizeUrl(url)
    if (!isSameSite(canonical, source.domain)) {
      throw new Error(`URL is outside the whitelisted domain ${source.domain}`)
    }
    if (source.pathPrefix && !new URL(canonical).pathname.startsWith(source.pathPrefix)) {
      throw new Error(`URL is outside the allowed path ${source.pathPrefix} for ${sourceId}`)
    }
    if (!this.cleaner.shouldFetchBody(source.copyrightPolicy)) {
      throw new Error(`Source ${sourceId} is ${source.copyrightPolicy}; body fetch is disabled`)
    }

    let page: WebFetchResponse
    try {
      page = await withRetry(() => this.webfetch.fetch(canonical, {
        accept: 'text/html,application/xhtml+xml',
        ...(signal ? { signal } : {}),
      }))
    } catch (error) {
      this.store.recordFetch({
        sourceId,
        requestedUrl: canonical,
        errorCode: error instanceof WebFetchError ? error.code : 'article-error',
        errorMessage: describeError(error),
      })
      throw error
    }

    const recordId = this.store.recordFetch({
      sourceId,
      requestedUrl: canonical,
      finalUrl: page.finalUrl,
      statusCode: page.statusCode,
      contentType: page.contentType,
      durationMs: page.durationMs,
      cacheHit: page.cacheHit,
    })
    this.store.recordRawDocument({ fetchRecordId: recordId, body: page.body, encoding: page.encoding })

    const article = this.cleaner.clean({
      item: { sourceId, field: source.field, url: canonical, title: '' },
      source,
      page,
    })
    const saved = this.store.saveArticle(article)
    return { article, id: saved.id }
  }

  private resolveSources(targets?: readonly string[]): NewsSource[] {
    if (!targets || targets.length === 0) return this.catalog.enabled()

    const result = new Map<string, NewsSource>()
    for (const target of targets) {
      const direct = this.catalog.get(target)
      if (direct) {
        result.set(direct.id, direct)
        continue
      }
      for (const source of this.catalog.byField(target)) {
        if (source.enabled) result.set(source.id, source)
      }
    }
    if (result.size === 0) throw new Error(`No matching sources: ${targets.join(', ')}`)
    return [...result.values()]
  }

  private async refreshSource(source: NewsSource, signal?: AbortSignal): Promise<SourceRefreshResult> {
    const startedAt = Date.now()
    let discovered = 0
    let inserted = 0
    let duplicates = 0
    let skipped = 0
    let failed = 0
    let firstArticleError: string | undefined

    this.onEvent({ type: 'source/start', sourceId: source.id, name: source.name })

    try {
      const discovery = await withRetry(() => this.discovery.discover(source, {
        ...(signal ? { signal } : {}),
      }))
      this.store.recordFetch({
        sourceId: source.id,
        requestedUrl: source.url,
        finalUrl: discovery.finalUrl,
        statusCode: discovery.statusCode,
        contentType: discovery.contentType,
        durationMs: discovery.durationMs,
        cacheHit: discovery.cacheHit,
      })
      discovered = discovery.items.length
      const cursor = this.store.cursorOf(source.id)
      const fresh = discovery.items.filter((item) => isFresh(item, cursor))
      const seen = new Set<string>()

      for (const item of fresh.slice(0, this.maxItems)) {
        let canonical: string
        try {
          canonical = normalizeUrl(item.url)
        } catch {
          skipped += 1
          continue
        }
        if (seen.has(canonical)) {
          duplicates += 1
          continue
        }
        seen.add(canonical)

        if (this.store.hasUrl(canonical)) {
          duplicates += 1
          continue
        }

        try {
          const page = await this.fetchArticle(source, item, canonical, signal)
          const article = this.cleaner.clean({
            item,
            source,
            ...(page ? { page } : {}),
          })
          const saved = this.store.saveArticle(article)
          if (saved.inserted) {
            inserted += 1
            this.onEvent({ type: 'article/saved', article, id: saved.id })
          } else {
            duplicates += 1
          }
        } catch (error) {
          failed += 1
          firstArticleError ??= describeError(error)
          this.onEvent({
            type: 'article/skipped',
            url: item.url,
            reason: describeError(error),
          })
        }
      }

      const latest = Math.max(
        ...discovery.items.map((item) => item.lastModified ?? item.publishedAt ?? 0),
        0,
      )
      this.store.markSourceSuccess(source.id, latest || undefined)

      const status: RefreshStatus = failed > 0 && inserted === 0 ? 'failed' : failed > 0 ? 'partial' : 'ok'
      const result: SourceRefreshResult = {
        sourceId: source.id,
        name: source.name,
        field: source.field,
        status,
        discovered,
        inserted,
        duplicates,
        skipped,
        failed,
        durationMs: Date.now() - startedAt,
        ...(status === 'failed' && firstArticleError ? { error: firstArticleError } : {}),
      }
      this.onEvent({ type: 'source/end', result })
      return result
    } catch (error) {
      const message = describeError(error)
      this.store.recordFetch({
        sourceId: source.id,
        requestedUrl: source.url,
        errorCode: error instanceof WebFetchError ? error.code : 'source-error',
        errorMessage: message,
      })
      this.store.markSourceFailure(source.id, message)
      this.onEvent({ type: 'source/error', sourceId: source.id, message })

      const result: SourceRefreshResult = {
        sourceId: source.id,
        name: source.name,
        field: source.field,
        status: 'failed',
        discovered,
        inserted,
        duplicates,
        skipped,
        failed,
        durationMs: Date.now() - startedAt,
        error: message,
      }
      this.onEvent({ type: 'source/end', result })
      return result
    }
  }

  private async fetchArticle(
    source: NewsSource,
    item: DiscoveredItem,
    canonical: string,
    signal?: AbortSignal,
  ): Promise<WebFetchResponse | undefined> {
    if (!this.cleaner.shouldFetchBody(source.copyrightPolicy)) return undefined
    if (!isSameSite(canonical, source.domain)) {
      throw new Error(`Off-whitelist article host: ${new URL(canonical).hostname}`)
    }

    let page: WebFetchResponse
    try {
      page = await withRetry(() => this.webfetch.fetch(canonical, {
        accept: 'text/html,application/xhtml+xml',
        ...(signal ? { signal } : {}),
      }))
    } catch (error) {
      this.store.recordFetch({
        sourceId: source.id,
        requestedUrl: canonical,
        errorCode: error instanceof WebFetchError ? error.code : 'article-error',
        errorMessage: describeError(error),
      })
      throw error
    }

    const recordId = this.store.recordFetch({
      sourceId: source.id,
      requestedUrl: canonical,
      finalUrl: page.finalUrl,
      statusCode: page.statusCode,
      contentType: page.contentType,
      durationMs: page.durationMs,
      cacheHit: page.cacheHit,
    })
    this.store.recordRawDocument({
      fetchRecordId: recordId,
      body: page.body,
      encoding: page.encoding,
      titleRaw: item.title,
    })

    if (page.statusCode < 200 || page.statusCode >= 300) {
      throw new Error(`Article returned HTTP ${page.statusCode}: ${canonical}`)
    }
    return page
  }
}

function isFresh(item: DiscoveredItem, cursor: number | undefined): boolean {
  if (!cursor) return true
  const timestamp = item.lastModified ?? item.publishedAt
  if (!timestamp) return true
  return timestamp >= cursor - CURSOR_OVERLAP_MS
}

async function mapLimit<T, R>(
  items: readonly T[],
  limit: number,
  worker: (item: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length)
  let next = 0

  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (true) {
      const index = next
      next += 1
      const item = items[index]
      if (item === undefined) return
      results[index] = await worker(item)
    }
  })

  await Promise.all(workers)
  return results
}

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

async function withRetry<T>(run: () => Promise<T>, attempts = 2): Promise<T> {
  let lastError: unknown
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      return await run()
    } catch (error) {
      lastError = error
      if (attempt === attempts || !isRetryable(error)) break
      await new Promise((resolve) => setTimeout(resolve, 800 * attempt))
    }
  }
  throw lastError
}

function isRetryable(error: unknown): boolean {
  if (!(error instanceof WebFetchError)) return false
  if (error.code === 'timeout' || error.code === 'network') return true
  return error.code === 'http' && (error.statusCode ?? 0) >= 500
}

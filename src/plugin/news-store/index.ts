import Database from 'better-sqlite3'
import { createId } from '../../utils/index.js'
import type { CleanArticle } from '../news-cleaner/index.js'
import { similarity } from '../news-cleaner/index.js'
import type { NewsField, NewsSource } from '../news-source/index.js'

export interface StoreOptions {
  readonly path?: string
}

export interface FetchRecordInput {
  readonly sourceId: string
  readonly requestedUrl: string
  readonly finalUrl?: string
  readonly statusCode?: number
  readonly contentType?: string
  readonly durationMs?: number
  readonly cacheHit?: boolean
  readonly errorCode?: string
  readonly errorMessage?: string
}

export interface StoredArticle extends CleanArticle {
  readonly id: string
  readonly savedAt: number
  readonly eventClusterId?: string
}

export interface ArticleQuery {
  readonly field?: NewsField
  readonly sourceIds?: readonly string[]
  readonly since?: number
  readonly until?: number
  readonly topic?: string
  readonly keyword?: string
  readonly limit?: number
  readonly offset?: number
}

export interface SourceHealth {
  readonly source: NewsSource
  readonly lastSuccessAt?: number
  readonly consecutiveFailures: number
  readonly lastError?: string
  readonly fetches24h: number
  readonly failures24h: number
  readonly avgLatencyMs?: number
  readonly articles24h: number
}

export interface EventCluster {
  readonly id: string
  readonly title: string
  readonly articleIds: readonly string[]
  readonly sourceCount: number
  readonly firstSeenAt: number
  readonly lastSeenAt: number
}

interface ArticleRow {
  readonly id: string
  readonly source_id: string
  readonly field: string
  readonly canonical_url: string
  readonly external_id: string | null
  readonly title: string
  readonly summary: string
  readonly content: string
  readonly author: string | null
  readonly topics: string
  readonly published_at: number | null
  readonly fetched_at: number
  readonly language: string
  readonly content_hash: string
  readonly quality_flags: string
  readonly created_at: number
  readonly event_cluster_id: string | null
}

export class NewsStore {
  private readonly db: Database.Database

  constructor(options: StoreOptions = {}) {
    this.db = new Database(options.path ?? ':memory:')
    this.db.pragma('foreign_keys = ON')
    this.db.pragma('journal_mode = WAL')
    this.migrate()
  }

  close(): void {
    this.db.close()
  }

  upsertSources(sources: readonly NewsSource[]): void {
    const statement = this.db.prepare(`
      INSERT INTO sources
        (id, name, domain, field, feed_type, url, enabled, priority,
         copyright_policy, language, updated_at)
      VALUES (@id, @name, @domain, @field, @feedType, @url, @enabled, @priority,
              @copyrightPolicy, @language, @updatedAt)
      ON CONFLICT(id) DO UPDATE SET
        name = excluded.name,
        domain = excluded.domain,
        field = excluded.field,
        feed_type = excluded.feed_type,
        url = excluded.url,
        enabled = excluded.enabled,
        priority = excluded.priority,
        copyright_policy = excluded.copyright_policy,
        language = excluded.language,
        updated_at = excluded.updated_at
    `)

    const run = this.db.transaction((items: readonly NewsSource[]) => {
      for (const source of items) {
        statement.run({
          id: source.id,
          name: source.name,
          domain: source.domain,
          field: source.field,
          feedType: source.feedType,
          url: source.url,
          enabled: source.enabled ? 1 : 0,
          priority: source.priority,
          copyrightPolicy: source.copyrightPolicy,
          language: source.language,
          updatedAt: Date.now(),
        })
      }
    })
    run(sources)
  }

  recordFetch(input: FetchRecordInput): string {
    const id = createId('fetch')
    this.db.prepare(`
      INSERT INTO fetch_records
        (id, source_id, requested_url, final_url, status_code, content_type,
         fetched_at, duration_ms, cache_hit, error_code, error_message)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id,
      input.sourceId,
      input.requestedUrl,
      input.finalUrl ?? null,
      input.statusCode ?? null,
      input.contentType ?? null,
      Date.now(),
      input.durationMs ?? null,
      input.cacheHit ? 1 : 0,
      input.errorCode ?? null,
      input.errorMessage ?? null,
    )
    return id
  }

  recordRawDocument(input: {
    readonly fetchRecordId: string
    readonly body: string
    readonly encoding?: string
    readonly titleRaw?: string
  }): string {
    const id = createId('raw')
    this.db.prepare(`
      INSERT INTO raw_documents
        (id, fetch_record_id, content_hash, body, encoding, title_raw, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(
      id,
      input.fetchRecordId,
      hashBody(input.body),
      input.body.slice(0, 2_000_000),
      input.encoding ?? 'utf-8',
      input.titleRaw ?? null,
      Date.now(),
    )
    return id
  }

  markSourceSuccess(sourceId: string, cursor?: number): void {
    this.db.prepare(`
      INSERT INTO source_state (source_id, last_success_at, last_cursor, consecutive_failures, last_error)
      VALUES (?, ?, ?, 0, NULL)
      ON CONFLICT(source_id) DO UPDATE SET
        last_success_at = excluded.last_success_at,
        last_cursor = COALESCE(excluded.last_cursor, source_state.last_cursor),
        consecutive_failures = 0,
        last_error = NULL
    `).run(sourceId, Date.now(), cursor ?? null)
  }

  markSourceFailure(sourceId: string, message: string): void {
    this.db.prepare(`
      INSERT INTO source_state (source_id, last_success_at, consecutive_failures, last_error)
      VALUES (?, NULL, 1, ?)
      ON CONFLICT(source_id) DO UPDATE SET
        consecutive_failures = source_state.consecutive_failures + 1,
        last_error = excluded.last_error
    `).run(sourceId, message.slice(0, 500))
  }

  cursorOf(sourceId: string): number | undefined {
    const row = this.db.prepare(
      'SELECT last_cursor FROM source_state WHERE source_id = ?',
    ).get(sourceId) as { last_cursor: number | null } | undefined
    return row?.last_cursor ?? undefined
  }

  /**
   * Idempotent insert. Returns the existing id when canonical URL or content
   * hash already exists, so repeated refreshes are harmless.
   */
  saveArticle(article: CleanArticle): { readonly id: string; readonly inserted: boolean } {
    const existing = this.db.prepare(`
      SELECT id FROM articles
      WHERE canonical_url = ? OR content_hash = ?
      ORDER BY created_at
      LIMIT 1
    `).get(article.canonicalUrl, article.contentHash) as { id: string } | undefined

    if (existing) return { id: existing.id, inserted: false }

    const id = createId('article')
    this.db.prepare(`
      INSERT INTO articles
        (id, source_id, field, canonical_url, external_id, title, summary, content,
         author, topics, published_at, fetched_at, language, content_hash,
         quality_flags, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id,
      article.sourceId,
      article.field,
      article.canonicalUrl,
      article.externalId ?? null,
      article.title,
      article.summary,
      article.content,
      article.author ?? null,
      JSON.stringify(article.topics),
      article.publishedAt ?? null,
      article.fetchedAt,
      article.language,
      article.contentHash,
      JSON.stringify(article.qualityFlags),
      Date.now(),
    )
    return { id, inserted: true }
  }

  hasUrl(url: string): boolean {
    return this.db.prepare('SELECT 1 FROM articles WHERE canonical_url = ?').get(url) !== undefined
  }

  getArticle(id: string): StoredArticle | undefined {
    const row = this.db.prepare('SELECT * FROM articles WHERE id = ?').get(id) as ArticleRow | undefined
    return row ? toArticle(row) : undefined
  }

  queryArticles(query: ArticleQuery = {}): StoredArticle[] {
    const where: string[] = []
    const params: Record<string, unknown> = {}

    if (query.field) {
      where.push('field = @field')
      params.field = query.field
    }
    if (query.sourceIds && query.sourceIds.length > 0) {
      where.push(`source_id IN (${query.sourceIds.map((_, index) => `@source${index}`).join(', ')})`)
      query.sourceIds.forEach((id, index) => { params[`source${index}`] = id })
    }
    if (query.since !== undefined) {
      where.push('COALESCE(published_at, fetched_at) >= @since')
      params.since = query.since
    }
    if (query.until !== undefined) {
      where.push('COALESCE(published_at, fetched_at) <= @until')
      params.until = query.until
    }
    if (query.topic) {
      where.push('topics LIKE @topic')
      params.topic = `%"${query.topic}"%`
    }
    if (query.keyword) {
      where.push('(title LIKE @keyword OR summary LIKE @keyword OR content LIKE @keyword)')
      params.keyword = `%${query.keyword}%`
    }

    const limit = Math.max(1, Math.min(query.limit ?? 20, 100))
    params.limit = limit
    params.offset = Math.max(0, query.offset ?? 0)

    const rows = this.db.prepare(`
      SELECT * FROM articles
      ${where.length > 0 ? `WHERE ${where.join(' AND ')}` : ''}
      ORDER BY COALESCE(published_at, fetched_at) DESC
      LIMIT @limit OFFSET @offset
    `).all(params) as ArticleRow[]

    return rows.map(toArticle)
  }

  countArticles(since?: number): number {
    const row = since === undefined
      ? this.db.prepare('SELECT COUNT(*) AS count FROM articles').get()
      : this.db.prepare(
        'SELECT COUNT(*) AS count FROM articles WHERE COALESCE(published_at, fetched_at) >= ?',
      ).get(since)
    return (row as { count: number }).count
  }

  sourceHealth(): SourceHealth[] {
    const since = Date.now() - 24 * 60 * 60_000
    const rows = this.db.prepare(`
      SELECT s.*, st.last_success_at, st.consecutive_failures, st.last_error,
        (SELECT COUNT(*) FROM fetch_records f WHERE f.source_id = s.id AND f.fetched_at >= @since) AS fetches,
        (SELECT COUNT(*) FROM fetch_records f WHERE f.source_id = s.id AND f.fetched_at >= @since AND f.error_code IS NOT NULL) AS failures,
        (SELECT AVG(duration_ms) FROM fetch_records f WHERE f.source_id = s.id AND f.fetched_at >= @since AND f.error_code IS NULL) AS latency,
        (SELECT COUNT(*) FROM articles a WHERE a.source_id = s.id AND a.fetched_at >= @since) AS articles
      FROM sources s
      LEFT JOIN source_state st ON st.source_id = s.id
      ORDER BY s.priority, s.id
    `).all({ since }) as (SourceRow & {
      last_success_at: number | null
      consecutive_failures: number | null
      last_error: string | null
      fetches: number
      failures: number
      latency: number | null
      articles: number
    })[]

    return rows.map((row) => ({
      source: toSource(row),
      ...(row.last_success_at ? { lastSuccessAt: row.last_success_at } : {}),
      consecutiveFailures: row.consecutive_failures ?? 0,
      ...(row.last_error ? { lastError: row.last_error } : {}),
      fetches24h: row.fetches,
      failures24h: row.failures,
      ...(row.latency ? { avgLatencyMs: Math.round(row.latency) } : {}),
      articles24h: row.articles,
    }))
  }

  /**
   * Greedy event clustering over recent articles. Cross-source duplicates and
   * near-identical headlines are grouped; originals are never deleted.
   */
  clusterNewsEvents(options: { readonly since?: number; readonly minSources?: number } = {}): EventCluster[] {
    const since = options.since ?? Date.now() - 48 * 60 * 60_000
    const articles = this.queryArticles({ since, limit: 200 })
    const clusters: { title: string; articles: StoredArticle[] }[] = []

    for (const article of articles) {
      const target = clusters.find((cluster) =>
        cluster.articles.some((member) =>
          member.contentHash === article.contentHash
          || similarity(member.title, article.title) >= 0.55))

      if (target) {
        target.articles.push(article)
      } else {
        clusters.push({ title: article.title, articles: [article] })
      }
    }

    const minSources = options.minSources ?? 1
    const result: EventCluster[] = []

    for (const cluster of clusters) {
      const sourceCount = new Set(cluster.articles.map((article) => article.sourceId)).size
      if (sourceCount < minSources) continue

      const id = createId('cluster')
      const times = cluster.articles.map((article) => article.publishedAt ?? article.fetchedAt)
      const record: EventCluster = {
        id,
        title: cluster.title,
        articleIds: cluster.articles.map((article) => article.id),
        sourceCount,
        firstSeenAt: Math.min(...times),
        lastSeenAt: Math.max(...times),
      }
      this.persistCluster(record, cluster.articles[0]?.id)
      result.push(record)
    }

    return result
  }

  private persistCluster(cluster: EventCluster, primaryArticleId: string | undefined): void {
    const save = this.db.transaction(() => {
      this.db.prepare(`
        INSERT INTO event_clusters (id, title, primary_article_id, source_count, first_seen_at, last_seen_at)
        VALUES (?, ?, ?, ?, ?, ?)
      `).run(
        cluster.id,
        cluster.title,
        primaryArticleId ?? null,
        cluster.sourceCount,
        cluster.firstSeenAt,
        cluster.lastSeenAt,
      )
      const update = this.db.prepare('UPDATE articles SET event_cluster_id = ? WHERE id = ?')
      for (const articleId of cluster.articleIds) update.run(cluster.id, articleId)
    })
    save()
  }

  private migrate(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS sources (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        domain TEXT NOT NULL,
        field TEXT NOT NULL,
        feed_type TEXT NOT NULL,
        url TEXT NOT NULL,
        enabled INTEGER NOT NULL DEFAULT 1,
        priority INTEGER NOT NULL DEFAULT 2,
        copyright_policy TEXT NOT NULL,
        language TEXT NOT NULL DEFAULT 'en',
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS source_state (
        source_id TEXT PRIMARY KEY REFERENCES sources(id) ON DELETE CASCADE,
        last_success_at INTEGER,
        last_cursor INTEGER,
        consecutive_failures INTEGER NOT NULL DEFAULT 0,
        last_error TEXT
      );

      CREATE TABLE IF NOT EXISTS fetch_records (
        id TEXT PRIMARY KEY,
        source_id TEXT NOT NULL,
        requested_url TEXT NOT NULL,
        final_url TEXT,
        status_code INTEGER,
        content_type TEXT,
        fetched_at INTEGER NOT NULL,
        duration_ms INTEGER,
        cache_hit INTEGER NOT NULL DEFAULT 0,
        error_code TEXT,
        error_message TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_fetch_source ON fetch_records(source_id, fetched_at);

      CREATE TABLE IF NOT EXISTS raw_documents (
        id TEXT PRIMARY KEY,
        fetch_record_id TEXT NOT NULL REFERENCES fetch_records(id) ON DELETE CASCADE,
        content_hash TEXT NOT NULL,
        body TEXT NOT NULL,
        encoding TEXT NOT NULL,
        published_at_raw TEXT,
        title_raw TEXT,
        author_raw TEXT,
        created_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS articles (
        id TEXT PRIMARY KEY,
        source_id TEXT NOT NULL,
        field TEXT NOT NULL,
        canonical_url TEXT NOT NULL UNIQUE,
        external_id TEXT,
        title TEXT NOT NULL,
        summary TEXT NOT NULL,
        content TEXT NOT NULL,
        author TEXT,
        topics TEXT NOT NULL,
        published_at INTEGER,
        fetched_at INTEGER NOT NULL,
        language TEXT NOT NULL,
        content_hash TEXT NOT NULL,
        quality_flags TEXT NOT NULL,
        event_cluster_id TEXT,
        created_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_articles_time ON articles(published_at DESC, fetched_at DESC);
      CREATE INDEX IF NOT EXISTS idx_articles_field ON articles(field, published_at DESC);
      CREATE INDEX IF NOT EXISTS idx_articles_source ON articles(source_id, fetched_at DESC);
      CREATE INDEX IF NOT EXISTS idx_articles_hash ON articles(content_hash);

      CREATE TABLE IF NOT EXISTS event_clusters (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        primary_article_id TEXT,
        source_count INTEGER NOT NULL,
        first_seen_at INTEGER NOT NULL,
        last_seen_at INTEGER NOT NULL
      );
    `)
  }
}

interface SourceRow {
  readonly id: string
  readonly name: string
  readonly domain: string
  readonly field: string
  readonly feed_type: string
  readonly url: string
  readonly enabled: number
  readonly priority: number
  readonly copyright_policy: string
  readonly language: string
}

function toSource(row: SourceRow): NewsSource {
  return {
    id: row.id,
    name: row.name,
    domain: row.domain,
    field: row.field as NewsField,
    feedType: row.feed_type as NewsSource['feedType'],
    url: row.url,
    enabled: row.enabled === 1,
    priority: row.priority,
    fetchIntervalMs: 0,
    timeoutMs: 20_000,
    maxConcurrency: 1,
    copyrightPolicy: row.copyright_policy as NewsSource['copyrightPolicy'],
    language: row.language === 'zh' ? 'zh' : 'en',
  }
}

function toArticle(row: ArticleRow): StoredArticle {
  return {
    id: row.id,
    sourceId: row.source_id,
    field: row.field as NewsField,
    canonicalUrl: row.canonical_url,
    ...(row.external_id ? { externalId: row.external_id } : {}),
    title: row.title,
    summary: row.summary,
    content: row.content,
    ...(row.author ? { author: row.author } : {}),
    topics: JSON.parse(row.topics) as string[],
    ...(row.published_at ? { publishedAt: row.published_at } : {}),
    publishedAtUnknown: row.published_at === null,
    language: row.language === 'zh' ? 'zh' : 'en',
    contentHash: row.content_hash,
    qualityFlags: JSON.parse(row.quality_flags) as StoredArticle['qualityFlags'],
    fetchedAt: row.fetched_at,
    savedAt: row.created_at,
    ...(row.event_cluster_id ? { eventClusterId: row.event_cluster_id } : {}),
  }
}

function hashBody(body: string): string {
  let hash = 0
  for (let index = 0; index < body.length; index += 1) {
    hash = (hash * 31 + body.charCodeAt(index)) | 0
  }
  return (hash >>> 0).toString(16)
}

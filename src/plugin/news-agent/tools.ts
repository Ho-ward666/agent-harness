import type { Scope } from '../../core/scope/index.js'
import { defineTool } from '../../core/tools/index.js'
import type { ToolRegistry } from '../../core/tools/index.js'
import type { NewsRuntime } from '../../news/runtime.js'
import { isSameSite, normalizeUrl } from '../news-cleaner/index.js'
import type { NewsField } from '../news-source/index.js'
import { buildBriefing as buildDigest } from './briefing.js'

export interface NewsToolDeps {
  readonly runtime: NewsRuntime
}

export function registerNewsTools(
  tools: ToolRegistry,
  deps: NewsToolDeps,
  scope?: Scope,
): () => void {
  const { runtime } = deps
  const disposers = [
    tools.register(defineTool({
      name: 'list_news_sources',
      description: 'List configured news sources with 24h health, fetch counts and failures.',
      parameters: {},
      execute() {
        return {
          sources: runtime.store.sourceHealth().map((health) => ({
            id: health.source.id,
            name: health.source.name,
            field: health.source.field,
            enabled: health.source.enabled,
            priority: health.source.priority,
            policy: health.source.copyrightPolicy,
            lastSuccessAt: health.lastSuccessAt,
            consecutiveFailures: health.consecutiveFailures,
            lastError: health.lastError,
            fetches24h: health.fetches24h,
            failures24h: health.failures24h,
            articles24h: health.articles24h,
          })),
        }
      },
    }), scope),

    tools.register(defineTool({
      name: 'refresh_news_sources',
      description: 'Run incremental collection for enabled sources, one field, or specific source ids.',
      parameters: {
        sourceIds: { type: 'array', description: 'Specific source ids to refresh.' },
        field: { type: 'string', description: 'Field to refresh: ai, tech or finance.' },
      },
      async execute(args: { sourceIds?: string[]; field?: string }, context) {
        const targets = args.sourceIds ?? (args.field ? [args.field] : undefined)
        const results = await runtime.refresh(targets)
        return {
          refreshed: results.length,
          inserted: results.reduce((total, result) => total + result.inserted, 0),
          failed: results.filter((result) => result.status === 'failed').length,
          results,
        }
      },
    }), scope),

    tools.register(defineTool({
      name: 'fetch_news_article',
      description: 'Fetch one whitelisted article by stored id or URL, clean it, and persist it.',
      parameters: {
        articleId: { type: 'string', description: 'Stored article id.' },
        url: { type: 'string', description: 'Article URL inside a whitelisted source domain.' },
      },
      async execute(args: { articleId?: string; url?: string }, context) {
        if (args.articleId) {
          const article = runtime.store.getArticle(args.articleId)
          if (!article) throw new Error(`Unknown article: ${args.articleId}`)
          return { article: summarize(article) }
        }
        if (!args.url) throw new Error('Provide articleId or url')

        const canonical = normalizeUrl(args.url)
        const source = runtime.catalog.list().find((candidate) =>
          isSameSite(canonical, candidate.domain))
        if (!source) throw new Error(`URL is not in the source whitelist: ${args.url}`)

        const ingested = await runtime.ingestUrl(source.id, canonical, context.signal)
        return { article: summarize(ingested.article), id: ingested.id }
      },
    }), scope),

    tools.register(defineTool({
      name: 'query_news',
      description: 'Query stored news by field, time window, topic and keyword. Always cite the returned links.',
      parameters: {
        field: { type: 'string', description: 'ai, tech or finance.' },
        sinceHours: { type: 'number', description: 'Look-back window in hours, default 24.' },
        topic: { type: 'string', description: 'Topic key, for example models, chips, rates.' },
        keyword: { type: 'string', description: 'Full-text keyword.' },
        limit: { type: 'number', description: 'Maximum articles, default 20.' },
      },
      execute(args: {
        field?: string
        sinceHours?: number
        topic?: string
        keyword?: string
        limit?: number
      }) {
        const since = Date.now() - (args.sinceHours ?? 24) * 60 * 60_000
        const articles = runtime.store.queryArticles({
          ...(args.field ? { field: args.field as NewsField } : {}),
          ...(args.topic ? { topic: args.topic } : {}),
          ...(args.keyword ? { keyword: args.keyword } : {}),
          since,
          limit: args.limit ?? 20,
        })
        return {
          count: articles.length,
          articles: articles.map(summarize),
          note: articles.length === 0 ? '没有匹配记录。先刷新来源，或放宽时间窗口。' : undefined,
        }
      },
    }), scope),

    tools.register(defineTool({
      name: 'cluster_news_events',
      description: 'Group recent articles about the same event and count distinct sources.',
      parameters: {
        sinceHours: { type: 'number', description: 'Look-back window in hours, default 48.' },
        minSources: { type: 'number', description: 'Only return events reported by at least N sources.' },
      },
      execute(args: { sinceHours?: number; minSources?: number }) {
        const since = Date.now() - (args.sinceHours ?? 48) * 60 * 60_000
        const clusters = runtime.store.clusterNewsEvents({
          since,
          ...(args.minSources ? { minSources: args.minSources } : {}),
        })
        return {
          count: clusters.length,
          events: clusters.slice(0, 20).map((cluster) => ({
            title: cluster.title,
            sourceCount: cluster.sourceCount,
            articles: cluster.articleIds
              .map((id) => runtime.store.getArticle(id))
              .filter((article) => article !== undefined),
          })),
        }
      },
    }), scope),

    tools.register(defineTool({
      name: 'summarize_news',
      description: 'Build a citation-bearing briefing for a field or topic. Use its records, do not invent facts.',
      parameters: {
        field: { type: 'string', description: 'ai, tech or finance.' },
        sinceHours: { type: 'number', description: 'Look-back window in hours, default 24.' },
        topic: { type: 'string', description: 'Topic key.' },
        limit: { type: 'number', description: 'Maximum stories, default 40.' },
      },
      execute(args: { field?: string; sinceHours?: number; topic?: string; limit?: number }) {
        const since = Date.now() - (args.sinceHours ?? 24) * 60 * 60_000
        const briefing = buildDigest(runtime.store, {
          since,
          ...(args.field ? { field: args.field as NewsField } : {}),
          ...(args.topic ? { topic: args.topic } : {}),
          ...(args.limit ? { limit: args.limit } : {}),
        })
        return { briefing }
      },
    }), scope),
  ]

  return () => {
    for (const dispose of disposers) dispose()
  }
}

function summarize(article: {
  readonly id?: string
  readonly title: string
  readonly summary: string
  readonly content: string
  readonly canonicalUrl: string
  readonly sourceId: string
  readonly field: NewsField
  readonly publishedAt?: number
  readonly fetchedAt: number
  readonly topics: readonly string[]
  readonly qualityFlags: readonly string[]
}) {
  return {
    ...(article.id ? { id: article.id } : {}),
    title: article.title,
    sourceId: article.sourceId,
    field: article.field,
    publishedAt: new Date(article.publishedAt ?? article.fetchedAt).toISOString(),
    url: article.canonicalUrl,
    summary: article.summary || article.content.slice(0, 240),
    topics: article.topics,
    qualityFlags: article.qualityFlags,
  }
}

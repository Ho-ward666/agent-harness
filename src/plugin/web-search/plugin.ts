import type { Scope } from '../../core/scope/index.js'
import { defineTool } from '../../core/tools/index.js'
import type { ToolRegistry } from '../../core/tools/index.js'
import { BingSearchProvider } from './bing.js'
import { BilibiliSearchProvider } from './bilibili.js'
import { SerperSearchProvider } from './serper.js'
import { WebSearchService } from './service.js'
import { SoSearchProvider } from './so.js'
import { SogouSearchProvider } from './sogou.js'
import type { WebSearchProvider } from './types.js'

export interface WebSearchPluginOptions {
  readonly provider?: WebSearchProvider
  readonly providers?: readonly WebSearchProvider[]
  /** Skip exact repeat queries after the first search. */
  readonly rejectDuplicates?: boolean
  /** Return only titles, URLs, snippets and backend status. */
  readonly compact?: boolean
  readonly defaultLimit?: number
  readonly maxLimit?: number
}

export class WebSearchPlugin {
  readonly name = 'web-search'

  private readonly service: WebSearchService
  private readonly options: WebSearchPluginOptions

  constructor(options: WebSearchPluginOptions = {}) {
    this.options = options
    const providers = options.providers
      ?? (options.provider ? [options.provider] : defaultProviders())
    this.service = new WebSearchService(providers)
  }

  install(tools: ToolRegistry, scope?: Scope): () => void {
    const service = this.service
    const options = this.options
    const seen = new Set<string>()

    return tools.register(defineTool({
      name: 'web_search',
      description:
        'Search the web through multiple engines, fuse and deduplicate their rankings, '
        + 'and return titles, URLs, snippets, participating backends and per-backend status.',
      parameters: {
        query: {
          type: 'string',
          required: true,
          description: 'Search query.',
        },
        site: {
          type: 'string',
          description: 'Optional domain to narrow the search, for example zhihu.com or xiaohongshu.com.',
        },
        limit: {
          type: 'number',
          description: 'Maximum fused results, between 1 and 10. Defaults to 8.',
        },
      },
      async execute(args: { query: string; site?: string; limit?: number }, context) {
        const site = args.site?.trim().replace(/^site:/i, '')
        const query = site ? `${args.query} site:${site}` : args.query
        const quoted = /["“「]([^"”」]{2,24})["”」]/.exec(args.query)?.[1]?.trim()
        const first = args.query.trim().split(/\s+/)[0]?.replace(/^["“「]|["”」]$/g, '')
        const phrase = quoted ?? (first && first.length <= 20 ? first : undefined)
        const fallbackQuery = phrase && phrase !== args.query.trim()
          ? (site ? `site:${site} ${phrase}` : phrase)
          : undefined
        const key = query.trim().toLowerCase().replace(/\s+/g, ' ')
        if (options.rejectDuplicates && seen.has(key)) {
          return {
            query: args.query,
            site,
            duplicate: true,
            message: 'This exact query was already searched. Use the earlier results or try a materially different query.',
          }
        }
        seen.add(key)
        const report = await service.search(query, {
          limit: Math.min(args.limit ?? options.defaultLimit ?? 8, options.maxLimit ?? 10),
          signal: context.signal,
          ...(fallbackQuery ? { fallbackQuery } : {}),
        })
        if (!options.compact) return { ...report, query: args.query, site }
        return {
          query: args.query,
          site,
          results: report.results.map(({ title, url, snippet }) => ({ title, url, snippet })),
          backends: report.backends.map(({ name, status, results, error }) => ({
            name,
            status,
            results,
            ...(error ? { error: clip(error, 160) } : {}),
          })),
          ...(report.cached ? { cached: true } : {}),
        }
      },
    }), scope)
  }
}

function clip(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max)}…` : text
}

function defaultProviders(): WebSearchProvider[] {
  const configured = (process.env.WEB_SEARCH_BACKENDS ?? 'serper,bing,sogou,so,bilibili')
    .split(',')
    .map((name) => name.trim().toLowerCase())
    .filter((name) => name.length > 0)

  const providers: WebSearchProvider[] = []
  for (const name of configured) {
    if (name === 'bing') providers.push(new BingSearchProvider())
    else if (name === 'bilibili' || name === 'b站') providers.push(new BilibiliSearchProvider())
    else if (name === 'so' || name === '360') providers.push(new SoSearchProvider())
    else if (name === 'sogou') providers.push(new SogouSearchProvider())
    else if (name === 'serper') providers.push(new SerperSearchProvider())
  }

  return providers.length > 0
    ? providers
    : [new SerperSearchProvider(), new BingSearchProvider(), new SogouSearchProvider(), new SoSearchProvider(), new BilibiliSearchProvider()]
}

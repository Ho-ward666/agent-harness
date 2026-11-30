import type { Scope } from '../../core/scope/index.js'
import { defineTool } from '../../core/tools/index.js'
import type { ToolRegistry } from '../../core/tools/index.js'
import { BingSearchProvider } from './bing.js'
import { DuckDuckGoSearchProvider } from './duckduckgo.js'
import { WebSearchService } from './service.js'
import { SoSearchProvider } from './so.js'
import { SogouSearchProvider } from './sogou.js'
import type { WebSearchProvider } from './types.js'

export interface WebSearchPluginOptions {
  readonly provider?: WebSearchProvider
  readonly providers?: readonly WebSearchProvider[]
}

export class WebSearchPlugin {
  readonly name = 'web-search'

  private readonly service: WebSearchService

  constructor(options: WebSearchPluginOptions = {}) {
    const providers = options.providers
      ?? (options.provider ? [options.provider] : defaultProviders())
    this.service = new WebSearchService(providers)
  }

  install(tools: ToolRegistry, scope?: Scope): () => void {
    const service = this.service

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
        limit: {
          type: 'number',
          description: 'Maximum fused results, between 1 and 10. Defaults to 8.',
        },
      },
      async execute(args: { query: string; limit?: number }, context) {
        const report = await service.search(args.query, {
          limit: args.limit,
          signal: context.signal,
        })
        return report
      },
    }), scope)
  }
}

function defaultProviders(): WebSearchProvider[] {
  const configured = (process.env.WEB_SEARCH_BACKENDS ?? 'bing,so')
    .split(',')
    .map((name) => name.trim().toLowerCase())
    .filter((name) => name.length > 0)

  const providers: WebSearchProvider[] = []
  for (const name of configured) {
    if (name === 'bing') providers.push(new BingSearchProvider())
    else if (name === 'so' || name === '360') providers.push(new SoSearchProvider())
    else if (name === 'sogou') providers.push(new SogouSearchProvider())
    else if (name === 'duckduckgo') providers.push(new DuckDuckGoSearchProvider())
  }

  return providers.length > 0 ? providers : [new BingSearchProvider(), new SoSearchProvider()]
}

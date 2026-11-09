import type { Scope } from '../../core/scope/index.js'
import { defineTool } from '../../core/tools/index.js'
import type { ToolRegistry } from '../../core/tools/index.js'
import { DuckDuckGoSearchProvider } from './duckduckgo.js'
import { WebSearchService } from './service.js'
import type { WebSearchProvider } from './types.js'

export interface WebSearchPluginOptions {
  readonly provider?: WebSearchProvider
}

export class WebSearchPlugin {
  readonly name = 'web-search'

  private readonly service: WebSearchService

  constructor(options: WebSearchPluginOptions = {}) {
    this.service = new WebSearchService(options.provider ?? new DuckDuckGoSearchProvider())
  }

  install(tools: ToolRegistry, scope?: Scope): () => void {
    const service = this.service

    return tools.register(defineTool({
      name: 'web_search',
      description: 'Search the web and return titles, URLs, and snippets.',
      parameters: {
        query: {
          type: 'string',
          required: true,
          description: 'Search query.',
        },
        limit: {
          type: 'number',
          description: 'Maximum results, between 1 and 10.',
        },
      },
      async execute(args: { query: string; limit?: number }, context) {
        const results = await service.search(args.query, {
          limit: args.limit,
          signal: context.signal,
        })
        return { query: args.query, results }
      },
    }), scope)
  }
}

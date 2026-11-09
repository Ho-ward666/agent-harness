import type {
  WebSearchOptions,
  WebSearchProvider,
  WebSearchResult,
} from './types.js'

const DEFAULT_LIMIT = 5
const MAX_LIMIT = 10

export class WebSearchService {
  constructor(private readonly provider: WebSearchProvider) {}

  async search(query: string, options: WebSearchOptions = {}): Promise<WebSearchResult[]> {
    const normalized = query.trim()
    if (normalized.length === 0) {
      throw new Error('Search query must not be empty')
    }

    const limit = Math.max(1, Math.min(options.limit ?? DEFAULT_LIMIT, MAX_LIMIT))
    return [...await this.provider.search({
      query: normalized,
      limit,
      ...(options.signal ? { signal: options.signal } : {}),
    })]
  }
}

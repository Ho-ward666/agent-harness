export interface WebSearchRequest {
  readonly query: string
  readonly limit: number
  readonly signal?: AbortSignal
}

export interface WebSearchResult {
  readonly title: string
  readonly url: string
  readonly snippet: string
}

export interface WebSearchProvider {
  search(request: WebSearchRequest): Promise<readonly WebSearchResult[]>
}

export interface WebSearchOptions {
  readonly limit?: number
  readonly signal?: AbortSignal
}

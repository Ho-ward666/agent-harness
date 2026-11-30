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
  readonly name: string
  search(request: WebSearchRequest): Promise<readonly WebSearchResult[]>
}

export interface WebSearchOptions {
  readonly limit?: number
  readonly signal?: AbortSignal
  /** Retried only when the primary query returns dictionary-style noise. */
  readonly fallbackQuery?: string
}

export interface FusedSearchResult extends WebSearchResult {
  /** Backends that returned this URL, in rank order. */
  readonly backends: readonly string[]
  /** Reciprocal rank fusion score; useful for debugging and tie-breaking. */
  readonly score: number
}

export interface WebSearchBackendStatus {
  readonly name: string
  readonly status: 'ok' | 'failed'
  readonly results: number
  readonly durationMs: number
  readonly error?: string
}

export interface WebSearchReport {
  readonly query: string
  readonly results: readonly FusedSearchResult[]
  readonly backends: readonly WebSearchBackendStatus[]
  readonly cached?: boolean
}

import type {
  FusedSearchResult,
  WebSearchBackendStatus,
  WebSearchOptions,
  WebSearchProvider,
  WebSearchReport,
} from './types.js'

const DEFAULT_LIMIT = 8
const MAX_LIMIT = 10
const RRF_K = 60
const BACKEND_TIMEOUT_MS = 10_000

interface BackendRun {
  readonly provider: WebSearchProvider
  readonly status: 'ok' | 'failed'
  readonly results: readonly { readonly title: string; readonly url: string; readonly snippet: string }[]
  readonly durationMs: number
  readonly error?: string
}

/**
 * Queries every backend in parallel and fuses their rankings with reciprocal
 * rank fusion, so a URL surfaced by several engines outranks a single hit.
 */
export class WebSearchService {
  private readonly backends: readonly WebSearchProvider[]

  constructor(backends: WebSearchProvider | readonly WebSearchProvider[]) {
    this.backends = Array.isArray(backends) ? [...backends] : [backends as WebSearchProvider]
    if (this.backends.length === 0) throw new Error('At least one search backend is required')
  }

  async search(query: string, options: WebSearchOptions = {}): Promise<WebSearchReport> {
    const normalized = query.trim()
    if (normalized.length === 0) {
      throw new Error('Search query must not be empty')
    }

    const limit = Math.max(1, Math.min(options.limit ?? DEFAULT_LIMIT, MAX_LIMIT))
    const runs = await Promise.all(this.backends.map((provider) => this.run(provider, normalized, limit, options.signal)))
    const backends = runs.map(statusOf)

    if (backends.every((backend) => backend.status === 'failed')) {
      throw new Error(`All search backends failed: ${backends.map((backend) => `${backend.name}: ${backend.error}`).join('; ')}`)
    }

    return {
      query: normalized,
      results: fuse(runs, limit),
      backends,
    }
  }

  private async run(
    provider: WebSearchProvider,
    query: string,
    limit: number,
    signal: AbortSignal | undefined,
  ): Promise<BackendRun> {
    const startedAt = Date.now()
    const combined = AbortSignal.any([
      ...(signal ? [signal] : []),
      AbortSignal.timeout(BACKEND_TIMEOUT_MS),
    ])

    try {
      const results = await provider.search({ query, limit, signal: combined })
      return {
        provider,
        status: 'ok',
        results,
        durationMs: Date.now() - startedAt,
      }
    } catch (error) {
      return {
        provider,
        status: 'failed',
        results: [],
        durationMs: Date.now() - startedAt,
        error: error instanceof Error ? error.message : String(error),
      }
    }
  }
}

function statusOf(run: BackendRun): WebSearchBackendStatus {
  return {
    name: run.provider.name,
    status: run.status,
    results: run.results.length,
    durationMs: run.durationMs,
    ...(run.error ? { error: run.error } : {}),
  }
}

function fuse(runs: readonly BackendRun[], limit: number): FusedSearchResult[] {
  const merged = new Map<string, {
    title: string
    url: string
    snippet: string
    score: number
    readonly backends: Set<string>
  }>()

  for (const run of runs) {
    if (run.status !== 'ok') continue
    run.results.forEach((result, index) => {
      const key = dedupeKey(result.url)
      const entry = merged.get(key) ?? {
        title: result.title,
        url: result.url,
        snippet: result.snippet,
        score: 0,
        backends: new Set<string>(),
      }
      entry.score += 1 / (RRF_K + index + 1)
      entry.backends.add(run.provider.name)
      if (!entry.title.trim() && result.title.trim()) entry.title = result.title
      if (result.snippet.length > entry.snippet.length) entry.snippet = result.snippet
      merged.set(key, entry)
    })
  }

  return [...merged.values()]
    .sort((left, right) => right.score - left.score)
    .slice(0, limit)
    .map((entry) => ({
      title: entry.title,
      url: entry.url,
      snippet: entry.snippet,
      backends: [...entry.backends],
      score: Number(entry.score.toFixed(6)),
    }))
}

function dedupeKey(rawUrl: string): string {
  try {
    const url = new URL(rawUrl)
    url.hash = ''
    for (const key of [...url.searchParams.keys()]) {
      if (/^(utm_.+|spm|from|ref|source)$/i.test(key)) url.searchParams.delete(key)
    }
    const host = url.hostname.replace(/^www\./, '').toLowerCase()
    const path = url.pathname.replace(/\/+$/, '')
    return `${host}${path}${url.search}`
  } catch {
    return rawUrl
  }
}

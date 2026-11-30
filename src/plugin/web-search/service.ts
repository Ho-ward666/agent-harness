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
const CACHE_TTL_MS = 10 * 60_000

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
  private readonly cache = new Map<string, { readonly expiresAt: number; readonly report: WebSearchReport }>()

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
    const cacheKey = `${normalized}\u0000${limit}\u0000${options.fallbackQuery ?? ''}`
    const cached = this.cache.get(cacheKey)
    if (cached && cached.expiresAt > Date.now()) {
      return { ...cached.report, cached: true }
    }

    const primary = await this.runAll(normalized, limit, options.signal)
    const keyPhrase = options.fallbackQuery?.replace(/^site:\S+\s*/i, '').trim()
    const fallback = options.fallbackQuery && worthFallback(primary, keyPhrase)
      ? await this.runAll(options.fallbackQuery, limit, options.signal)
      : []
    const runs = [...primary, ...fallback]
    const backends = mergeStatus(primary, fallback)

    if (backends.every((backend) => backend.status === 'failed')) {
      throw new Error(`All search backends failed: ${backends.map((backend) => `${backend.name}: ${backend.error}`).join('; ')}`)
    }

    const results = fuse(runs, limit)
    const useful = results.filter((result) => !isNoiseUrl(result.url))
    const ordered = useful.length >= 2
      ? [...useful, ...results.filter((result) => isNoiseUrl(result.url))]
      : results

    const report: WebSearchReport = {
      query: normalized,
      results: ordered.slice(0, limit),
      backends,
    }
    this.cache.set(cacheKey, { expiresAt: Date.now() + CACHE_TTL_MS, report })
    return report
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

  private async runAll(
    query: string,
    limit: number,
    signal: AbortSignal | undefined,
  ): Promise<BackendRun[]> {
    return Promise.all(this.backends.map((provider) => this.run(provider, query, limit, signal)))
  }
}

function mergeStatus(primary: readonly BackendRun[], fallback: readonly BackendRun[]): WebSearchBackendStatus[] {
  const merged = new Map<string, WebSearchBackendStatus>()
  for (const run of [...primary, ...fallback]) {
    const previous = merged.get(run.provider.name)
    if (!previous) {
      merged.set(run.provider.name, {
        name: run.provider.name,
        status: run.status,
        results: run.results.length,
        durationMs: run.durationMs,
        ...(run.error ? { error: run.error } : {}),
      })
      continue
    }
    merged.set(run.provider.name, {
      ...previous,
      status: previous.status === 'ok' || run.status === 'ok' ? 'ok' : 'failed',
      results: previous.results + run.results.length,
      durationMs: previous.durationMs + run.durationMs,
    })
  }
  return [...merged.values()]
}

const NOISE_HOSTS = /(^|\.)(baike\.baidu\.com|baike\.so\.com|zdic\.net|hanyuguoxue\.com|wiktionary\.org|hanzipi\.com|shidianguji\.com|hgcha\.com|amap\.com|gaode\.com|dict\.revised\.moe\.edu\.tw)$/

function worthFallback(runs: readonly BackendRun[], keyPhrase: string | undefined): boolean {
  const top = fuse(runs, 5)
  if (top.length === 0) return true
  const generic = top.filter((result) => isNoiseUrl(result.url))
  if (generic.length >= 3) return true
  if (!keyPhrase) return false

  const key = keyPhrase.toLowerCase()
  const hits = top.filter((result) =>
    `${result.title} ${result.snippet}`.toLowerCase().includes(key)).length
  return hits <= 1
}

function isNoiseUrl(url: string): boolean {
  try {
    return NOISE_HOSTS.test(new URL(url).hostname)
  } catch {
    return false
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
      entry.score += (isNoiseUrl(result.url) ? 0.5 : 1) / (RRF_K + index + 1)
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

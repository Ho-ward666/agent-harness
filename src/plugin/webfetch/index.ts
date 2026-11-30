import { lookup } from 'node:dns/promises'
import { isIP } from 'node:net'
import { RobotsRules } from './robots.js'
import { WebFetchError } from './types.js'
import type {
  WebFetchOptions,
  WebFetchRequestOptions,
  WebFetchResponse,
} from './types.js'

export { RobotsRules } from './robots.js'
export { WebFetchPlugin } from './plugin.js'
export type { WebFetchPluginOptions } from './plugin.js'
export { WebFetchError } from './types.js'
export type {
  WebFetchErrorCode,
  WebFetchOptions,
  WebFetchRequestOptions,
  WebFetchResponse,
} from './types.js'

const DEFAULT_ACCEPT = 'text/html,application/xhtml+xml,application/xml,application/json;q=0.9,*/*;q=0.8'
const PRIVATE_V4 = [
  /^10\./,
  /^127\./,
  /^169\.254\./,
  /^192\.168\./,
  /^172\.(1[6-9]|2\d|3[01])\./,
]

const DEFAULTS: WebFetchOptions = {
  userAgent: 'NewsAgent/0.1 (+https://github.com/agent-harness)',
  timeoutMs: 20_000,
  maxBytes: 5 * 1024 * 1024,
  maxRedirects: 5,
  allowPrivateHosts: false,
  respectRobots: true,
  cacheTtlMs: 5 * 60_000,
  fetcher: fetch,
}

interface CacheEntry {
  readonly expiresAt: number
  readonly response: WebFetchResponse
}

/**
 * Outbound HTTP for the news pipeline. Every hop is validated, bodies are
 * capped, and robots.txt is consulted before a page is requested.
 */
export class WebFetch {
  private readonly options: WebFetchOptions
  private readonly cache = new Map<string, CacheEntry>()
  private readonly robots = new Map<string, { readonly expiresAt: number; readonly rules: RobotsRules }>()

  constructor(options: Partial<WebFetchOptions> = {}) {
    this.options = { ...DEFAULTS, ...options }
  }

  async fetch(url: string, request: WebFetchRequestOptions = {}): Promise<WebFetchResponse> {
    const startedAt = Date.now()
    const requested = this.parse(url)

    const cached = this.cache.get(requested.toString())
    if (cached && cached.expiresAt > startedAt) {
      return { ...cached.response, cacheHit: true }
    }

    await this.assertPublic(requested)
    if (this.options.respectRobots && !request.skipRobots) {
      await this.assertRobots(requested)
    }

    const { response, finalUrl } = await this.request(requested, request)
    const bytes = new TextEncoder().encode(response.body).byteLength

    const result: WebFetchResponse = {
      requestedUrl: requested.toString(),
      finalUrl: finalUrl.toString(),
      statusCode: response.status,
      contentType: response.contentType,
      encoding: response.encoding,
      body: response.body,
      bytes,
      durationMs: Date.now() - startedAt,
      cacheHit: false,
      redirects: response.redirects,
      fetchedAt: Date.now(),
    }

    if (result.statusCode >= 200 && result.statusCode < 300) {
      this.cache.set(requested.toString(), {
        expiresAt: result.fetchedAt + this.options.cacheTtlMs,
        response: result,
      })
    }
    return result
  }

  clearCache(): void {
    this.cache.clear()
  }

  private parse(url: string): URL {
    let parsed: URL
    try {
      parsed = new URL(url)
    } catch {
      throw new WebFetchError('invalid-url', `Invalid URL: ${url}`)
    }

    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new WebFetchError('blocked-scheme', `Blocked protocol: ${parsed.protocol}`)
    }
    if (this.options.allowedDomains && !isAllowedHost(parsed.hostname, this.options.allowedDomains)) {
      throw new WebFetchError('blocked-host', `Host not in whitelist: ${parsed.hostname}`)
    }
    return parsed
  }

  private async assertPublic(url: URL): Promise<void> {
    if (this.options.allowPrivateHosts) return

    const host = url.hostname.replace(/^\[|\]$/g, '')
    if (isIP(host) !== 0) {
      if (isPrivateAddress(host)) {
        throw new WebFetchError('blocked-host', `Blocked private address: ${host}`)
      }
      return
    }

    let addresses: { address: string }[]
    try {
      addresses = await lookup(host, { all: true })
    } catch {
      throw new WebFetchError('network', `Cannot resolve host: ${host}`)
    }
    if (addresses.some((entry) => isPrivateAddress(entry.address))) {
      throw new WebFetchError('blocked-host', `Host resolves to a private address: ${host}`)
    }
  }

  private async assertRobots(url: URL): Promise<void> {
    const origin = url.origin
    const now = Date.now()
    const cached = this.robots.get(origin)

    if (!cached || cached.expiresAt <= now) {
      const rules = await this.loadRobots(origin)
      this.robots.set(origin, { expiresAt: now + 60 * 60_000, rules })
      if (!rules.isAllowed(url, this.options.userAgent)) {
        throw new WebFetchError('blocked-by-robots', `robots.txt disallows ${url.pathname}`)
      }
      return
    }
    if (!cached.rules.isAllowed(url, this.options.userAgent)) {
      throw new WebFetchError('blocked-by-robots', `robots.txt disallows ${url.pathname}`)
    }
  }

  private async loadRobots(origin: string): Promise<RobotsRules> {
    try {
      const response = await this.request(new URL(`${origin}/robots.txt`), {
        accept: 'text/plain',
        maxBytes: 256 * 1024,
      })
      if (response.response.status !== 200) return new RobotsRules([])
      return RobotsRules.parse(response.response.body)
    } catch {
      // An unreachable robots.txt must not take the whole source offline.
      return new RobotsRules([])
    }
  }

  private async request(
    initial: URL,
    request: WebFetchRequestOptions,
  ): Promise<{
    response: {
      status: number
      contentType: string
      encoding: string
      body: string
      redirects: string[]
    }
    finalUrl: URL
  }> {
    const signals = [AbortSignal.timeout(this.options.timeoutMs)]
    if (request.signal) signals.push(request.signal)
    const signal = AbortSignal.any(signals)

    let current = initial
    const redirects: string[] = []

    while (true) {
      let response: Response
      try {
        response = await this.options.fetcher(current, {
          redirect: 'manual',
          signal,
          headers: {
            'user-agent': this.options.userAgent,
            accept: request.accept ?? DEFAULT_ACCEPT,
            'accept-language': 'zh-CN,zh;q=0.9,en;q=0.8',
          },
        })
      } catch (error) {
        if (signal.aborted) {
          if (request.signal?.aborted) {
            throw new WebFetchError('aborted', `Request cancelled: ${current}`)
          }
          throw new WebFetchError('timeout', `Timed out after ${this.options.timeoutMs}ms: ${current}`)
        }
        throw new WebFetchError('network', describe(error))
      }

      if (isRedirect(response.status)) {
        const location = response.headers.get('location')
        if (!location) {
          throw new WebFetchError('http', `Redirect without Location: ${current}`, response.status)
        }
        if (redirects.length >= this.options.maxRedirects) {
          throw new WebFetchError('blocked-redirect', `Too many redirects: ${initial}`)
        }

        const next = new URL(location, current)
        this.parse(next.toString())
        await this.assertPublic(next)
        if (this.options.respectRobots && !request.skipRobots) {
          await this.assertRobots(next)
        }
        redirects.push(next.toString())
        current = next
        continue
      }

      const body = await readBody(
        response,
        request.maxBytes ?? this.options.maxBytes,
        signal,
        request.signal,
      )
      return {
        response: {
          status: response.status,
          contentType: normalizeContentType(response.headers.get('content-type')),
          encoding: charsetOf(response.headers.get('content-type')),
          body: decode(body, charsetOf(response.headers.get('content-type'))),
          redirects,
        },
        finalUrl: current,
      }
    }
  }
}

function isRedirect(status: number): boolean {
  return status === 301 || status === 302 || status === 303 || status === 307 || status === 308
}

async function readBody(
  response: Response,
  maxBytes: number,
  signal: AbortSignal,
  requestSignal: AbortSignal | undefined,
): Promise<Uint8Array> {
  if (!response.body) return new Uint8Array()

  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  const onAbort = () => { void reader.cancel().catch(() => undefined) }
  signal.addEventListener('abort', onAbort, { once: true })

  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      total += value.byteLength
      if (total > maxBytes) {
        await reader.cancel()
        throw new WebFetchError('too-large', `Response exceeds ${maxBytes} bytes`)
      }
      chunks.push(value)
    }
    if (signal.aborted) throw abortError(requestSignal)
  } catch (error) {
    if (signal.aborted) throw abortError(requestSignal)
    throw error
  } finally {
    signal.removeEventListener('abort', onAbort)
  }

  const merged = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    merged.set(chunk, offset)
    offset += chunk.byteLength
  }
  return merged
}

function abortError(requestSignal: AbortSignal | undefined): WebFetchError {
  return requestSignal?.aborted
    ? new WebFetchError('aborted', 'Request cancelled while reading the body')
    : new WebFetchError('timeout', 'Timed out while reading the response body')
}

function decode(body: Uint8Array, charset: string): string {
  let decoded: string
  try {
    decoded = new TextDecoder(charset).decode(body)
  } catch {
    decoded = new TextDecoder('utf-8').decode(body)
  }
  if (replacementRatio(decoded) < 0.01) return decoded

  // Some Chinese sites omit charset or mislabel GBK as UTF-8.
  const fallback = new TextDecoder('gb18030').decode(body)
  return replacementRatio(fallback) < replacementRatio(decoded) ? fallback : decoded
}

function replacementRatio(text: string): number {
  if (text.length === 0) return 0
  let broken = 0
  for (const char of text) {
    if (char === '\uFFFD') broken += 1
  }
  return broken / text.length
}

function normalizeContentType(value: string | null): string {
  return (value ?? '').split(';')[0]?.trim().toLowerCase() ?? ''
}

function charsetOf(value: string | null): string {
  const match = /charset=([^;]+)/i.exec(value ?? '')
  return match?.[1]?.trim().replace(/^"|"$/g, '').toLowerCase() || 'utf-8'
}

function isAllowedHost(hostname: string, domains: readonly string[]): boolean {
  const host = hostname.toLowerCase()
  return domains.some((domain) => {
    const allowed = domain.toLowerCase()
    return host === allowed || host.endsWith(`.${allowed}`)
  })
}

function isPrivateAddress(address: string): boolean {
  const host = address.toLowerCase()
  if (host.includes(':')) {
    return host === '::1' || host.startsWith('fc') || host.startsWith('fd') || host.startsWith('fe80')
  }
  return PRIVATE_V4.some((pattern) => pattern.test(host))
}

function describe(error: unknown): string {
  if (error instanceof Error) return `${error.name}: ${error.message}`
  return String(error)
}

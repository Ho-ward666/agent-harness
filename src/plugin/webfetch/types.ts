export type WebFetchErrorCode =
  | 'invalid-url'
  | 'blocked-scheme'
  | 'blocked-host'
  | 'blocked-redirect'
  | 'blocked-by-robots'
  | 'timeout'
  | 'aborted'
  | 'network'
  | 'http'
  | 'too-large'

export interface WebFetchOptions {
  readonly userAgent: string
  readonly timeoutMs: number
  readonly maxBytes: number
  readonly maxRedirects: number
  readonly allowPrivateHosts: boolean
  /** Restricts every request and redirect hop to these hosts when set. */
  readonly allowedDomains?: readonly string[]
  readonly respectRobots: boolean
  readonly cacheTtlMs: number
  readonly fetcher: typeof fetch
}

export interface WebFetchRequestOptions {
  readonly signal?: AbortSignal
  readonly maxBytes?: number
  readonly accept?: string
  readonly skipRobots?: boolean
}

export interface WebFetchResponse {
  readonly requestedUrl: string
  readonly finalUrl: string
  readonly statusCode: number
  readonly contentType: string
  readonly encoding: string
  readonly body: string
  readonly bytes: number
  readonly durationMs: number
  readonly cacheHit: boolean
  readonly redirects: readonly string[]
  readonly fetchedAt: number
}

export class WebFetchError extends Error {
  constructor(
    readonly code: WebFetchErrorCode,
    message: string,
    readonly statusCode?: number,
  ) {
    super(message)
    this.name = 'WebFetchError'
  }
}

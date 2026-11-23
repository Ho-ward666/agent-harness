export type NewsField = 'ai' | 'tech' | 'finance'

export type FeedType = 'rss' | 'api' | 'sitemap' | 'html'

export type CopyrightPolicy = 'full-text-internal' | 'summary-only' | 'metadata-only'

export interface NewsSource {
  readonly id: string
  readonly name: string
  readonly domain: string
  readonly field: NewsField
  readonly feedType: FeedType
  readonly url: string
  readonly enabled: boolean
  readonly priority: number
  readonly fetchIntervalMs: number
  readonly timeoutMs: number
  readonly maxConcurrency: number
  readonly copyrightPolicy: CopyrightPolicy
  readonly language: 'zh' | 'en'
  readonly siteUrl?: string
  /** Only keep discovered URLs whose path starts with this prefix. */
  readonly pathPrefix?: string
  /** Index pages that match pathPrefix but are not articles. */
  readonly excludePaths?: readonly string[]
}

export interface DiscoveredItem {
  readonly sourceId: string
  readonly field: NewsField
  readonly url: string
  readonly title: string
  readonly summary?: string
  readonly author?: string
  readonly externalId?: string
  readonly publishedAt?: number
  /** Sitemap change time. Used for cursors only, never as publishedAt. */
  readonly lastModified?: number
}

export interface DiscoveryResult {
  readonly sourceId: string
  readonly items: readonly DiscoveredItem[]
  readonly fetchedAt: number
  readonly finalUrl: string
  readonly statusCode: number
  readonly contentType: string
  readonly durationMs: number
  readonly cacheHit: boolean
}

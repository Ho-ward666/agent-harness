import type { Scope } from '../../core/scope/index.js'
import { defineTool } from '../../core/tools/index.js'
import type { ToolRegistry } from '../../core/tools/index.js'
import { extractArticle } from '../news-cleaner/index.js'
import { WebFetch, WebFetchError } from './index.js'

const DEFAULT_MAX_CHARS = 8_000
const MAX_CHARS_LIMIT = 30_000

export interface WebFetchPluginOptions {
  readonly fetcher?: WebFetch
}

/**
 * General-purpose page reader for the research agent. Unlike the news
 * pipeline it accepts any public host; robots.txt and private-address checks
 * still apply because they live in `WebFetch`.
 */
export class WebFetchPlugin {
  readonly name = 'web-fetch'

  private readonly fetcher: WebFetch
  private readonly failedHosts = new Map<string, number>()

  constructor(options: WebFetchPluginOptions = {}) {
    this.fetcher = options.fetcher ?? new WebFetch()
  }

  install(tools: ToolRegistry, scope?: Scope): () => void {
    const fetcher = this.fetcher
    const failedHosts = this.failedHosts

    return tools.register(defineTool({
      name: 'web_fetch',
      description:
        'Fetch any public HTTP(S) URL and return its readable text, title and metadata. '
        + 'Use it to open article links returned by web_search. It respects robots.txt and blocks private hosts; '
        + 'search-engine result pages and JavaScript-rendered sites usually fail.',
      parameters: {
        url: {
          type: 'string',
          required: true,
          description: 'Absolute URL to fetch.',
        },
        maxChars: {
          type: 'number',
          description: 'Maximum extracted characters, 500-30000. Defaults to 8000.',
        },
      },
      async execute(args: { url: string; maxChars?: number }, context) {
        const maxChars = Math.max(500, Math.min(args.maxChars ?? DEFAULT_MAX_CHARS, MAX_CHARS_LIMIT))
        const host = hostKey(args.url)
        const failedUntil = failedHosts.get(host)
        if (failedUntil && failedUntil > Date.now()) {
          throw new Error(`[network] ${host} 最近抓取失败，本次会话内不再重试；请改用其他来源`)
        }

        try {
          const page = await fetcher.fetch(args.url, {
            signal: context.signal,
            accept: 'text/html,application/xhtml+xml,application/json;q=0.9,text/plain;q=0.8,*/*;q=0.5',
          })
          const markup = /html|xml/i.test(page.contentType)
            || page.body.trimStart().startsWith('<')
          const extracted = markup ? extractArticle(page.body, page.finalUrl) : undefined
          const text = extracted?.text || (markup ? '' : page.body)

          return {
            url: page.finalUrl,
            statusCode: page.statusCode,
            contentType: page.contentType,
            ...(extracted?.title ? { title: extracted.title } : {}),
            ...(extracted?.byline ? { byline: extracted.byline } : {}),
            ...(extracted?.publishedAt
              ? { publishedAt: new Date(extracted.publishedAt).toISOString() }
              : {}),
            text: text.slice(0, maxChars),
            truncated: text.length > maxChars,
            bytes: page.bytes,
            durationMs: page.durationMs,
            cacheHit: page.cacheHit,
            ...(markup && text.trim().length === 0
              ? { note: '页面正文抽取为空，可能需要 JavaScript 渲染，可改用其他来源。' }
              : {}),
          }
        } catch (error) {
          if (error instanceof WebFetchError) {
            if (error.code === 'network' || error.code === 'timeout' || error.code === 'blocked-by-robots') {
              failedHosts.set(host, Date.now() + 10 * 60_000)
            }
            throw new Error(`[${error.code}] ${error.message}`)
          }
          throw error
        }
      },
    }), scope)
  }
}

function hostKey(rawUrl: string): string {
  try {
    const host = new URL(rawUrl).hostname.replace(/^www\./, '')
    if (/^\d+\.\d+\.\d+\.\d+$/.test(host) || host.includes(':')) return host
    const parts = host.split('.')
    return parts.length > 2 ? parts.slice(-2).join('.') : host
  } catch {
    return rawUrl
  }
}

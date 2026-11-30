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

  constructor(options: WebFetchPluginOptions = {}) {
    this.fetcher = options.fetcher ?? new WebFetch()
  }

  install(tools: ToolRegistry, scope?: Scope): () => void {
    const fetcher = this.fetcher

    return tools.register(defineTool({
      name: 'web_fetch',
      description:
        'Fetch any public HTTP(S) URL and return its readable text, title and metadata. '
        + 'Use it to open search results and verify facts. Respects robots.txt and blocks private hosts.',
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
            throw new Error(`[${error.code}] ${error.message}`)
          }
          throw error
        }
      },
    }), scope)
  }
}

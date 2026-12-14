import type { Scope } from '../../core/scope/index.js'
import { defineTool } from '../../core/tools/index.js'
import type { ToolRegistry } from '../../core/tools/index.js'
import { parseHTML } from 'linkedom'
import { extractArticle } from '../news-cleaner/index.js'
import { WebFetch, WebFetchError } from './index.js'

const DEFAULT_MAX_CHARS = 8_000
const MAX_CHARS_LIMIT = 30_000

export interface WebFetchPluginOptions {
  readonly fetcher?: WebFetch
  readonly defaultMaxChars?: number
  readonly rejectDuplicates?: boolean
  readonly compact?: boolean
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
  private readonly options: WebFetchPluginOptions

  constructor(options: WebFetchPluginOptions = {}) {
    this.options = options
    this.fetcher = options.fetcher ?? new WebFetch()
  }

  install(tools: ToolRegistry, scope?: Scope): () => void {
    const fetcher = this.fetcher
    const failedHosts = this.failedHosts
    const options = this.options
    const seenUrls = new Set<string>()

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
        const maxChars = Math.max(
          500,
          Math.min(args.maxChars ?? options.defaultMaxChars ?? DEFAULT_MAX_CHARS, MAX_CHARS_LIMIT),
        )
        const key = normalizedUrl(args.url)
        if (options.rejectDuplicates && seenUrls.has(key)) {
          return {
            url: args.url,
            duplicate: true,
            message: 'This URL was already fetched. Use the earlier result or choose a different source.',
          }
        }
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
          seenUrls.add(key)
          if (isBinaryMedia(page.contentType, page.finalUrl)) {
            const result = {
              url: page.finalUrl,
              statusCode: page.statusCode,
              contentType: page.contentType,
              bytes: page.bytes,
              durationMs: page.durationMs,
              cacheHit: page.cacheHit,
              binary: true,
              text: '',
              note: '二进制媒体文件，已确认可访问；直接使用 url 字段。',
            }
            return options.compact ? compactPage(result) : result
          }

          const markup = /html|xml/i.test(page.contentType)
            || page.body.trimStart().startsWith('<')
          const extracted = markup ? extractArticle(page.body, page.finalUrl) : undefined
          const text = extracted?.text || (markup ? '' : page.body)
          const media = markup ? extractMedia(page.body, page.finalUrl) : undefined
          const mediaIndex = mediaSummary(media)
          const body = text.slice(0, maxChars)

          const result = {
            url: page.finalUrl,
            statusCode: page.statusCode,
            contentType: page.contentType,
            ...(extracted?.title ? { title: extracted.title } : {}),
            ...(extracted?.byline ? { byline: extracted.byline } : {}),
            ...(extracted?.publishedAt
              ? { publishedAt: new Date(extracted.publishedAt).toISOString() }
              : {}),
            text: mediaIndex && text.length < 800 ? `${body}\n\n${mediaIndex}` : body,
            truncated: text.length > maxChars,
            bytes: page.bytes,
            durationMs: page.durationMs,
            cacheHit: page.cacheHit,
            ...(media ? { media } : {}),
            ...(markup && text.trim().length === 0 && !media
              ? { note: '页面正文抽取为空，可能需要 JavaScript 渲染，可改用其他来源。' }
              : {}),
          }
          return options.compact ? compactPage(result) : result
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

interface PageMedia {
  readonly images: readonly { readonly url: string; readonly alt?: string }[]
  readonly links: readonly { readonly url: string; readonly text?: string }[]
  readonly files: readonly string[]
}

function extractMedia(html: string, baseUrl: string): PageMedia | undefined {
  const { document } = parseHTML(html)
  const images = uniqueBy(
    [...document.querySelectorAll('img')].flatMap((node) => {
      const raw = node.getAttribute('src')
        ?? node.getAttribute('data-src')
        ?? node.getAttribute('data-preview-src')
      const url = raw ? absoluteUrl(raw, baseUrl) : undefined
      if (!url) return []
      const alt = short(node.getAttribute('alt') ?? '', 120)
      return [{ url, ...(alt ? { alt } : {}) }]
    }),
    (image) => image.url,
  ).slice(0, 12)

  const links = uniqueBy(
    [...document.querySelectorAll('a[href]')].flatMap((node) => {
      const href = node.getAttribute('href') ?? ''
      if (!href || href.startsWith('#') || href.startsWith('javascript:')) return []
      const url = absoluteUrl(href, baseUrl)
      if (!url) return []
      const text = short((node.getAttribute('aria-label') ?? node.textContent ?? '').trim(), 120)
      return [{ url, ...(text ? { text } : {}) }]
    }),
    (link) => link.url,
  ).slice(0, 20)

  const normalized = html.replace(/\\\//g, '/')
  const files = uniqueBy(
    [...normalized.matchAll(/(?:https?:\/\/[^\s"'<>]+?|\/[^"\s<>]+?)\.(?:gif|webp|mp4)(?:\?[^\s"'<>]*)?/gi)]
      .flatMap((match) => {
        const url = absoluteUrl(match[0], baseUrl)
        return url ? [url] : []
      }),
    (url) => url,
  ).sort((left, right) => Number(right.endsWith('.gif')) - Number(left.endsWith('.gif')))
    .slice(0, 12)

  return images.length > 0 || links.length > 0 || files.length > 0
    ? { images, links, files }
    : undefined
}

function mediaSummary(media: PageMedia | undefined): string | undefined {
  if (!media) return undefined
  const lines = [
    ...media.images.map((image) => `- 图片: ${image.alt ?? ''} ${image.url}`.trim()),
    ...media.links.map((link) => `- 链接: ${link.text ?? ''} ${link.url}`.trim()),
    ...media.files.map((url) => `- 媒体直链: ${url}`),
  ]
  return lines.length > 0 ? `页面媒体索引：\n${lines.slice(0, 20).join('\n')}` : undefined
}

function isBinaryMedia(contentType: string, url: string): boolean {
  if (/^(image|video|audio)\//i.test(contentType)) return true
  try {
    return /\.(gif|webp|png|jpe?g|mp4|webm|mp3|wav)$/i.test(new URL(url).pathname)
  } catch {
    return false
  }
}

function absoluteUrl(raw: string, baseUrl: string): string | undefined {
  try {
    return new URL(raw, baseUrl).toString()
  } catch {
    return undefined
  }
}

function uniqueBy<T>(items: readonly T[], keyOf: (item: T) => string): T[] {
  const seen = new Set<string>()
  return items.filter((item) => {
    const key = keyOf(item)
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

function short(text: string, max: number): string {
  const value = text.replace(/\s+/g, ' ').trim()
  return value.length > max ? `${value.slice(0, max - 1)}…` : value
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

function normalizedUrl(rawUrl: string): string {
  try {
    const url = new URL(rawUrl)
    url.hash = ''
    return url.toString()
  } catch {
    return rawUrl
  }
}

function compactPage(page: Record<string, unknown>): Record<string, unknown> {
  const fields = ['url', 'statusCode', 'title', 'publishedAt', 'text', 'truncated', 'note', 'binary']
  return Object.fromEntries(fields.flatMap((field) => (
    page[field] === undefined ? [] : [[field, page[field]]]
  )))
}

import { Readability } from '@mozilla/readability'
import { parseHTML } from 'linkedom'
import { parseDate } from '../../utils/dates.js'
import { normalizeContent } from './text.js'

const PAYWALL_MARKERS = [
  /subscribe to (continue|keep) reading/i,
  /create a free account to continue/i,
  /this article is for subscribers/i,
  /登录后(继续)?阅读/,
  /订阅后(继续)?阅读/,
  /开通会员/,
]

export interface ExtractedArticle {
  readonly title?: string
  readonly text: string
  readonly excerpt?: string
  readonly byline?: string
  readonly publishedAt?: number
  readonly siteName?: string
  readonly paywallSuspected: boolean
}

export function extractArticle(html: string, url: string): ExtractedArticle {
  const { document } = parseHTML(html)
  const meta = readMeta(document, url)

  let title: string | undefined
  let text = ''
  let excerpt: string | undefined
  let byline: string | undefined

  try {
    const reader = new Readability(document as unknown as Document, {
      charThreshold: 200,
      keepClasses: false,
    })
    const parsed = reader.parse()
    if (parsed) {
      title = parsed.title?.trim() || undefined
      text = normalizeContent(parsed.textContent ?? '')
      excerpt = parsed.excerpt?.trim() || undefined
      byline = parsed.byline?.trim() || undefined
    }
  } catch {
    // Readability throws on exotic markup; the fallback still yields text.
  }

  if (text.length < 200) {
    const fallback = fallbackText(document)
    if (fallback.length > text.length) text = fallback
  }

  const paywallSuspected = PAYWALL_MARKERS.some((pattern) =>
    pattern.test(text) || pattern.test(document.body?.textContent ?? ''))

  return {
    ...(title ? { title } : {}),
    text,
    ...(excerpt ? { excerpt } : {}),
    ...(byline ? { byline } : {}),
    ...(meta.publishedAt ? { publishedAt: meta.publishedAt } : {}),
    ...(meta.siteName ? { siteName: meta.siteName } : {}),
    paywallSuspected,
  }
}

function fallbackText(document: Document): string {
  const scope = document.querySelector('article')
    ?? document.querySelector('main')
    ?? document.querySelector('[itemprop="articleBody"]')
    ?? document.body

  if (!scope) return ''
  const paragraphs = [...scope.querySelectorAll('p')]
    .map((node) => node.textContent?.trim() ?? '')
    .filter((text) => text.length > 30)

  return normalizeContent(paragraphs.join('\n\n'))
}

function readMeta(
  document: Document,
  url: string,
): { readonly publishedAt?: number; readonly siteName?: string } {
  const metaContent = (selector: string): string | undefined => {
    const value = document.querySelector(selector)?.getAttribute('content')?.trim()
    return value || undefined
  }

  const published = metaContent('meta[property="article:published_time"]')
    ?? metaContent('meta[name="pubdate"]')
    ?? metaContent('meta[name="publishdate"]')
    ?? metaContent('meta[itemprop="datePublished"]')
    ?? document.querySelector('time[datetime]')?.getAttribute('datetime')
    ?? undefined

  const publishedAt = parseDate(published ?? undefined)
  const siteName = metaContent('meta[property="og:site_name"]')
  return {
    ...(publishedAt ? { publishedAt } : {}),
    ...(siteName ? { siteName } : {}),
  }
}

import { parseHTML } from 'linkedom'
import { parseDate } from '../../utils/dates.js'
import type { DiscoveredItem, NewsField } from './types.js'

export interface HtmlDiscoveryContext {
  readonly sourceId: string
  readonly field: NewsField
  readonly baseUrl: string
}

/**
 * Last-resort discovery for sites without a feed: read the index page and
 * keep article-looking anchors. The cleaner replaces titles with page titles.
 */
export function parseHtmlIndex(html: string, context: HtmlDiscoveryContext): DiscoveredItem[] {
  const { document } = parseHTML(html)
  const base = new URL(context.baseUrl)
  const seen = new Set<string>()
  const items: DiscoveredItem[] = []

  for (const anchor of document.querySelectorAll('a[href]')) {
    const href = anchor.getAttribute('href')
    if (!href || href.startsWith('#') || href.startsWith('mailto:')) continue

    let url: URL
    try {
      url = new URL(href, base)
    } catch {
      continue
    }
    if (url.hostname !== base.hostname) continue
    if (url.pathname === '/' || url.pathname === base.pathname) continue

    const title = (anchor.textContent ?? '').replace(/\s+/g, ' ').trim()
    if (title.length < 12 || seen.has(url.toString())) continue

    seen.add(url.toString())
    const time = anchor.querySelector('time')?.getAttribute('datetime')
      ?? anchor.parentElement?.querySelector('time')?.getAttribute('datetime')
    const publishedAt = parseDate(time ?? undefined)

    items.push({
      sourceId: context.sourceId,
      field: context.field,
      url: url.toString(),
      title,
      ...(publishedAt ? { publishedAt } : {}),
    })
    if (items.length >= 50) break
  }

  return items
}

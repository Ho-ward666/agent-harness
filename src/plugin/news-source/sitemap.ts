import { XMLParser } from 'fast-xml-parser'
import { parseDate } from '../../utils/dates.js'

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  textNodeName: '#text',
  trimValues: true,
  parseTagValue: false,
})

export interface SitemapEntry {
  readonly url: string
  readonly lastmod?: number
}

export interface SitemapDocument {
  readonly entries: readonly SitemapEntry[]
  readonly children: readonly string[]
}

export function parseSitemap(xml: string, baseUrl: string): SitemapDocument {
  const document = parser.parse(xml) as Record<string, unknown>
  const entries: SitemapEntry[] = []
  const children: string[] = []

  for (const node of asArray(record(document.urlset)?.url)) {
    const entry = record(node)
    const loc = textOf(entry?.loc)
    if (!loc) continue
    const lastmod = parseDate(textOf(entry?.lastmod))
    entries.push({ url: resolve(loc, baseUrl), ...(lastmod ? { lastmod } : {}) })
  }

  for (const node of asArray(record(document.sitemapindex)?.sitemap)) {
    const loc = textOf(record(node)?.loc)
    if (loc) children.push(resolve(loc, baseUrl))
  }

  return { entries, children }
}

function resolve(url: string, baseUrl: string): string {
  try {
    return new URL(url, baseUrl).toString()
  } catch {
    return url
  }
}

function textOf(value: unknown): string | undefined {
  if (typeof value === 'string') return value.trim() || undefined
  const node = record(value)
  return node ? textOf(node['#text']) : undefined
}

function record(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined
}

function asArray(value: unknown): unknown[] {
  if (value === undefined || value === null) return []
  return Array.isArray(value) ? value : [value]
}

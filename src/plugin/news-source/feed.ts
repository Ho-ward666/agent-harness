import { XMLParser } from 'fast-xml-parser'
import { parseDate } from '../../utils/dates.js'
import type { DiscoveredItem, NewsField } from './types.js'

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  textNodeName: '#text',
  cdataPropName: '#cdata',
  trimValues: true,
  parseTagValue: false,
})

export interface FeedParseContext {
  readonly sourceId: string
  readonly field: NewsField
  readonly baseUrl: string
}

export function parseFeed(xml: string, context: FeedParseContext): DiscoveredItem[] {
  const document = parser.parse(xml) as Record<string, unknown>
  const channel = record(record(document.rss)?.channel)
  const rdf = record(document['rdf:RDF'])
  const atom = record(document.feed)

  if (channel || rdf) {
    return asArray(channel?.item ?? rdf?.item)
      .map((node) => rssItem(record(node), context))
      .filter(isItem)
  }
  if (atom) {
    return asArray(atom.entry)
      .map((node) => atomEntry(record(node), context))
      .filter(isItem)
  }
  return []
}

export function parseJsonFeed(json: string, context: FeedParseContext): DiscoveredItem[] {
  const parsed: unknown = JSON.parse(json)
  const payload = Array.isArray(parsed) ? parsed : record(parsed)?.items ?? record(parsed)?.data

  return asArray(payload)
    .map((node) => {
      const item = record(node)
      if (!item) return undefined
      const url = textOf(item.url) ?? textOf(item.link) ?? textOf(item.permalink)
      const title = textOf(item.title) ?? textOf(item.headline)
      if (!url || !title) return undefined
      return toItem({
        url,
        title,
        summary: textOf(item.summary) ?? textOf(item.description),
        author: textOf(item.author),
        externalId: textOf(item.id) ?? textOf(item.guid),
        publishedAt: textOf(item.publishedAt) ?? textOf(item.published_at) ?? textOf(item.date),
      }, context)
    })
    .filter(isItem)
}

function rssItem(
  item: Record<string, unknown> | undefined,
  context: FeedParseContext,
): DiscoveredItem | undefined {
  if (!item) return undefined
  const url = linkOf(item.link) ?? textOf(item.guid)
  const title = textOf(item.title)
  if (!url || !title) return undefined

  return toItem({
    url,
    title,
    summary: textOf(item.description) ?? textOf(item['content:encoded']),
    author: textOf(item['dc:creator']) ?? textOf(item.author),
    externalId: textOf(item.guid) ?? url,
    publishedAt: textOf(item.pubDate) ?? textOf(item['dc:date']),
  }, context)
}

function atomEntry(
  entry: Record<string, unknown> | undefined,
  context: FeedParseContext,
): DiscoveredItem | undefined {
  if (!entry) return undefined
  const links = asArray(entry.link)
  const href = links
    .map((link) => record(link))
    .find((link) => link && (link['@_rel'] === undefined || link['@_rel'] === 'alternate'))
    ?.['@_href']
  const url = textOf(href)
  const title = textOf(entry.title)
  if (!url || !title) return undefined

  return toItem({
    url,
    title,
    summary: textOf(entry.summary) ?? textOf(entry.content),
    author: authorOf(entry.author),
    externalId: textOf(entry.id) ?? url,
    publishedAt: textOf(entry.published) ?? textOf(entry.updated),
  }, context)
}

function toItem(
  input: {
    readonly url: string
    readonly title: string
    readonly summary?: string
    readonly author?: string
    readonly externalId?: string
    readonly publishedAt?: string
  },
  context: FeedParseContext,
): DiscoveredItem | undefined {
  let resolved: URL
  try {
    resolved = new URL(input.url, context.baseUrl)
  } catch {
    return undefined
  }
  if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') return undefined

  return {
    sourceId: context.sourceId,
    field: context.field,
    url: resolved.toString(),
    title: collapse(input.title),
    ...(input.summary ? { summary: stripTags(input.summary).slice(0, 1200) } : {}),
    ...(input.author ? { author: collapse(input.author) } : {}),
    ...(input.externalId ? { externalId: collapse(input.externalId) } : {}),
    ...(parseDate(input.publishedAt) ? { publishedAt: parseDate(input.publishedAt) } : {}),
  }
}

function linkOf(value: unknown): string | undefined {
  const node = record(value)
  if (node) return textOf(node['@_href']) ?? textOf(node['#text'])
  return textOf(value)
}

function authorOf(value: unknown): string | undefined {
  const node = record(value)
  return textOf(node?.name) ?? textOf(node)
}

function textOf(value: unknown): string | undefined {
  if (typeof value === 'string') return value.trim() || undefined
  if (typeof value === 'number') return String(value)
  if (Array.isArray(value)) return textOf(value[0])
  const node = record(value)
  if (!node) return undefined
  return textOf(node['#text']) ?? textOf(node['#cdata']) ?? textOf(node['@_href'])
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

function isItem(value: DiscoveredItem | undefined): value is DiscoveredItem {
  return value !== undefined
}

function collapse(text: string): string {
  return text.replace(/\s+/g, ' ').trim()
}

function stripTags(html: string): string {
  return collapse(html.replace(/<[^>]+>/g, ' '))
}

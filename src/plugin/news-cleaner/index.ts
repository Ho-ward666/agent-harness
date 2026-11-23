import type { WebFetchResponse } from '../webfetch/index.js'
import type { CopyrightPolicy, DiscoveredItem, NewsField, NewsSource } from '../news-source/index.js'
import { extractArticle } from './extract.js'
import { contentFingerprint, normalizeTitle } from './text.js'
import { normalizeUrl } from './url.js'

export { extractArticle } from './extract.js'
export type { ExtractedArticle } from './extract.js'
export { contentFingerprint, normalizeContent, normalizeTitle, similarity, titleKey } from './text.js'
export { hostOf, isSameSite, normalizeUrl } from './url.js'

export type QualityFlag =
  | 'missing-title'
  | 'missing-date'
  | 'short-content'
  | 'paywall-suspected'
  | 'summary-only'
  | 'metadata-only'
  | 'template-page'

export interface CleanArticle {
  readonly sourceId: string
  readonly field: NewsField
  readonly canonicalUrl: string
  readonly externalId?: string
  readonly title: string
  readonly summary: string
  readonly content: string
  readonly author?: string
  readonly topics: readonly string[]
  readonly publishedAt?: number
  readonly publishedAtUnknown: boolean
  readonly language: 'zh' | 'en'
  readonly contentHash: string
  readonly qualityFlags: readonly QualityFlag[]
  readonly fetchedAt: number
}

export interface CleanInput {
  readonly item: DiscoveredItem
  readonly source: NewsSource
  readonly page?: WebFetchResponse
}

const TOPIC_KEYWORDS: Readonly<Record<string, readonly string[]>> = {
  models: ['model', 'llm', 'gpt', 'gemini', 'claude', '大模型', '模型'],
  chips: ['chip', 'gpu', 'nvidia', 'semiconductor', '芯片', '算力'],
  funding: ['funding', 'raises', 'series', 'valuation', '融资', '估值'],
  earnings: ['earnings', 'revenue', 'quarter', '财报', '营收'],
  regulation: ['regulator', 'regulation', 'antitrust', 'policy', '监管', '法案'],
  security: ['security', 'breach', 'vulnerability', 'hack', '安全', '漏洞'],
  cloud: ['cloud', 'aws', 'azure', '云'],
  robotics: ['robot', 'robotics', '机器人'],
  rates: ['fed', 'rate', 'inflation', '央行', '利率', '通胀'],
  markets: ['stock', 'market', 'shares', '股市', '美股'],
  deal: ['acquisition', 'merger', 'acquire', '收购', '并购'],
}

export class NewsCleaner {
  shouldFetchBody(policy: CopyrightPolicy): boolean {
    return policy === 'full-text-internal'
  }

  clean(input: CleanInput): CleanArticle {
    const { item, source, page } = input
    const extracted = page ? extractArticle(page.body, page.finalUrl) : undefined

    const title = normalizeTitle(extracted?.title ?? item.title)
    const content = source.copyrightPolicy === 'full-text-internal' && extracted
      ? extracted.text
      : ''
    const summary = firstNonEmpty(
      item.summary,
      extracted?.excerpt,
      content.slice(0, 280),
    )
    const publishedAt = extracted?.publishedAt ?? item.publishedAt
    const topics = topicsOf(`${title} ${summary} ${content.slice(0, 2000)}`)

    const flags: QualityFlag[] = []
    if (!title) flags.push('missing-title')
    if (publishedAt === undefined) flags.push('missing-date')
    if (source.copyrightPolicy === 'summary-only') flags.push('summary-only')
    if (source.copyrightPolicy === 'metadata-only') flags.push('metadata-only')
    if (source.copyrightPolicy === 'full-text-internal') {
      if (content.length < 300) flags.push('short-content')
      if (extracted?.paywallSuspected) flags.push('paywall-suspected')
      if (/enable javascript|javascript is disabled/i.test(content)) flags.push('template-page')
    }

    return {
      sourceId: source.id,
      field: source.field,
      canonicalUrl: normalizeUrl(page?.finalUrl ?? item.url, item.url),
      ...(item.externalId ? { externalId: item.externalId } : {}),
      title,
      summary,
      content,
      ...(item.author ?? extracted?.byline
        ? { author: item.author ?? extracted?.byline }
        : {}),
      topics,
      ...(publishedAt ? { publishedAt } : {}),
      publishedAtUnknown: publishedAt === undefined,
      language: source.language,
      contentHash: contentFingerprint(content || summary || title),
      qualityFlags: flags,
      fetchedAt: page?.fetchedAt ?? Date.now(),
    }
  }
}

function firstNonEmpty(...values: readonly (string | undefined)[]): string {
  return values.find((value) => value && value.trim().length > 0)?.trim() ?? ''
}

function topicsOf(text: string): string[] {
  const haystack = text.toLowerCase()
  return Object.entries(TOPIC_KEYWORDS)
    .filter(([, keywords]) => keywords.some((keyword) => haystack.includes(keyword)))
    .map(([topic]) => topic)
}

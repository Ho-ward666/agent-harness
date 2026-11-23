import { similarity } from '../news-cleaner/index.js'
import type { ArticleQuery, NewsStore, StoredArticle } from '../news-store/index.js'
import type { NewsField } from '../news-source/index.js'

export interface BriefingOptions extends ArticleQuery {
  readonly sinceHours?: number
  readonly now?: number
}

const FIELD_LABELS: Readonly<Record<NewsField, string>> = {
  ai: 'AI',
  tech: '科技',
  finance: '金融',
}

interface Story {
  readonly primary: StoredArticle
  readonly related: StoredArticle[]
}

/**
 * Deterministic, citation-bearing digest. The model may rewrite the prose,
 * but every fact it needs is already tied to a stored article and URL.
 */
export function buildBriefing(store: NewsStore, options: BriefingOptions = {}): string {
  const now = options.now ?? Date.now()
  const since = options.since ?? now - (options.sinceHours ?? 24) * 60 * 60_000
  const articles = store.queryArticles({ ...options, since, limit: options.limit ?? 40 })

  if (articles.length === 0) {
    return [
      `## 新闻简报（${formatTime(since)} 至 ${formatTime(now)}）`,
      '',
      '该时间窗口内没有已采集的新闻。先执行来源刷新，或放宽时间范围。',
    ].join('\n')
  }

  const stories = groupStories(articles)
  const lines: string[] = [
    `## 新闻简报（${formatTime(since)} 至 ${formatTime(now)}）`,
    '',
    `共 ${articles.length} 篇报道、${stories.length} 个事件，来自 ${new Set(articles.map((a) => a.sourceId)).size} 个来源。`,
  ]

  for (const field of ['ai', 'tech', 'finance'] as const) {
    const scoped = stories.filter((story) => story.primary.field === field)
    if (scoped.length === 0) continue

    lines.push('', `### ${FIELD_LABELS[field]}（${countArticles(scoped)} 篇 / ${scoped.length} 个事件）`)
    scoped.forEach((story, index) => {
      lines.push('', ...storyLines(story, index + 1))
    })
  }

  if (articles.some((article) => article.field === 'finance')) {
    lines.push('', '> 金融信息仅供研究参考，不构成投资建议。')
  }
  return lines.join('\n')
}

function storyLines(story: Story, index: number): string[] {
  const { primary, related } = story
  const time = formatTime(primary.publishedAt ?? primary.fetchedAt)
  const lines = [
    `[${index}] ${primary.title}`,
    `    来源：${primary.sourceId} · ${time}`,
    `    链接：${primary.canonicalUrl}`,
  ]

  const excerpt = (primary.summary || primary.content).replace(/\s+/g, ' ').slice(0, 180)
  if (excerpt) lines.push(`    摘要：${excerpt}${excerpt.length >= 180 ? '…' : ''}`)

  if (related.length > 0) {
    const sources = new Set([primary, ...related].map((article) => article.sourceId))
    lines.push(`    关联报道：${related.length} 篇，涉及 ${sources.size} 个来源`)
    for (const article of related.slice(0, 3)) {
      lines.push(`      - ${article.sourceId}: ${article.canonicalUrl}`)
    }
  }
  return lines
}

function groupStories(articles: readonly StoredArticle[]): Story[] {
  const stories: { primary: StoredArticle; related: StoredArticle[] }[] = []

  for (const article of articles) {
    const story = stories.find((candidate) =>
      candidate.primary.field === article.field
      && (candidate.primary.contentHash === article.contentHash
        || similarity(candidate.primary.title, article.title) >= 0.55))

    if (story) {
      story.related.push(article)
    } else {
      stories.push({ primary: article, related: [] })
    }
  }
  return stories
}

function countArticles(stories: readonly Story[]): number {
  return stories.reduce((total, story) => total + 1 + story.related.length, 0)
}

export function formatTime(timestamp: number): string {
  return new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(new Date(timestamp))
}

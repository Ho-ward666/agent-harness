import { mkdirSync } from 'node:fs'
import { buildBriefing } from './plugin/news-agent/index.js'
import { formatTime } from './plugin/news-agent/briefing.js'
import type { NewsField } from './plugin/news-source/index.js'
import { NewsRuntime } from './news/runtime.js'

const DEFAULT_DB = '.local/news.db'

mkdirSync('.local', { recursive: true })
const runtime = new NewsRuntime({ storeOptions: { path: process.env.NEWS_DB_PATH ?? DEFAULT_DB } })
const [command, ...rest] = process.argv.slice(2)

try {
  switch (command) {
    case 'sources':
      printSources()
      break
    case 'refresh':
      await refresh(rest)
      break
    case 'news':
      printNews(parseFlags(rest))
      break
    case 'brief':
      printBrief(parseFlags(rest))
      break
    default:
      usage()
      process.exitCode = 1
  }
} finally {
  runtime.close()
}

function printSources(): void {
  console.log('ID               FIELD    PRI  POLICY             24h ARTICLES  FAILURES')
  for (const health of runtime.store.sourceHealth()) {
    const flags = `${health.source.enabled ? '' : ' (off)'}`
    console.log(
      `${health.source.id.padEnd(16)} ${health.source.field.padEnd(8)} ${health.source.priority}    ${health.source.copyrightPolicy.padEnd(18)} ${String(health.articles24h).padEnd(12)} ${health.failures24h}${flags}`,
    )
  }
}

async function refresh(targets: readonly string[]): Promise<void> {
  const results = await runtime.refresh(targets.length > 0 ? targets : undefined)
  for (const result of results) {
    console.log(
      `${result.status.padEnd(8)} ${result.name.padEnd(22)} +${result.inserted} new, ${result.duplicates} dup, ${result.failed} failed, ${result.durationMs}ms${result.error ? ` — ${result.error}` : ''}`,
    )
  }
}

function printNews(flags: Record<string, string>): void {
  const sinceHours = parseWindow(flags.since)
  const articles = runtime.store.queryArticles({
    ...(flags.field ? { field: flags.field as NewsField } : {}),
    ...(flags.topic ? { topic: flags.topic } : {}),
    ...(flags.keyword ? { keyword: flags.keyword } : {}),
    since: Date.now() - sinceHours * 60 * 60_000,
    limit: Number(flags.limit ?? 20),
  })

  if (articles.length === 0) {
    console.log('没有匹配的新闻。先运行 refresh。')
    return
  }
  for (const article of articles) {
    console.log(`- [${article.field}] ${article.title}`)
    console.log(`  ${article.sourceId} · ${formatTime(article.publishedAt ?? article.fetchedAt)} · ${article.canonicalUrl}`)
  }
}

function printBrief(flags: Record<string, string>): void {
  console.log(buildBriefing(runtime.store, {
    sinceHours: parseWindow(flags.since),
    ...(flags.field ? { field: flags.field as NewsField } : {}),
    ...(flags.topic ? { topic: flags.topic } : {}),
    ...(flags.limit ? { limit: Number(flags.limit) } : {}),
  }))
}

function parseFlags(args: readonly string[]): Record<string, string> {
  const flags: Record<string, string> = {}
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index]
    if (!arg?.startsWith('--')) continue
    const key = arg.slice(2)
    const value = args[index + 1]
    if (value && !value.startsWith('--')) {
      flags[key] = value
      index += 1
    } else {
      flags[key] = 'true'
    }
  }
  return flags
}

function parseWindow(value: string | undefined): number {
  if (!value || value === 'true') return 24
  const match = /^(\d+(?:\.\d+)?)([hd])$/.exec(value)
  if (!match) return 24
  return Number(match[1]) * (match[2] === 'd' ? 24 : 1)
}

function usage(): void {
  console.log(`用法：
  news sources
  news refresh [ai|tech|finance|<source-id>]
  news news [--since 24h] [--field ai] [--topic chips] [--keyword 关键词] [--limit 20]
  news brief [--since 24h] [--field finance]`)
}

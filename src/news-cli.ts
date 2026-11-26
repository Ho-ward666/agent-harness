import { mkdirSync } from 'node:fs'
import { buildBriefing } from './plugin/news-agent/index.js'
import { formatTime } from './plugin/news-agent/briefing.js'
import type { NewsField } from './plugin/news-source/index.js'
import { NewsRuntime } from './news/runtime.js'
import { loadDotEnv } from './utils/env.js'

loadDotEnv()

const DEFAULT_DB = '.local/news.db'
const MAX_ITEMS = Math.max(1, Number(process.env.NEWS_MAX_ITEMS) || 20)

mkdirSync('.local', { recursive: true })
const controller = new AbortController()
const progress = new Map<string, number>()
let interrupted = false

process.once('SIGINT', () => {
  if (interrupted) process.exit(130)
  interrupted = true
  controller.abort()
  console.log('\n收到 Ctrl+C，正在取消未完成的请求…（再按一次强制退出）')
})

const runtime = new NewsRuntime({
  storeOptions: { path: process.env.NEWS_DB_PATH ?? DEFAULT_DB },
  maxItemsPerSource: MAX_ITEMS,
  onEvent(event) {
    if (event.type === 'source/start') {
      progress.set(event.sourceId, 0)
      console.log(`→ ${event.name} 采集中…`)
      return
    }
    if (event.type === 'article/saved') {
      const count = (progress.get(event.article.sourceId) ?? 0) + 1
      progress.set(event.article.sourceId, count)
      if (count % 5 === 0) console.log(`   · 已保存 ${count} 篇`)
      return
    }
    if (event.type === 'source/end') {
      const result = event.result
      console.log(
        `${result.status === 'failed' ? '✗' : result.status === 'partial' ? '!' : '✓'} `
        + `${result.name}  +${result.inserted} 新 / ${result.duplicates} 重复 / ${result.failed} 失败`
        + `  ${(result.durationMs / 1000).toFixed(1)}s`
        + `${result.error ? `  — ${result.error}` : ''}`,
      )
      return
    }
    if (event.type === 'source/error') {
      console.log(`✗ ${event.sourceId}：${event.message}`)
    }
  },
})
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
} catch (error) {
  console.error(`错误：${error instanceof Error ? error.message : String(error)}`)
  process.exitCode = 1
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
  const scope = targets.length > 0 ? targets.join(', ') : '全部启用来源'
  console.log(`开始采集：${scope}（每来源最多 ${MAX_ITEMS} 篇，可用 NEWS_MAX_ITEMS 调整）`)

  const startedAt = Date.now()
  const results = await runtime.refresh(
    targets.length > 0 ? targets : undefined,
    controller.signal,
  )
  const inserted = results.reduce((total, result) => total + result.inserted, 0)
  const failed = results.filter((result) => result.status === 'failed').length
  console.log(
    `完成：${results.length} 个来源，新增 ${inserted} 篇，失败 ${failed} 个，`
    + `耗时 ${((Date.now() - startedAt) / 1000).toFixed(1)}s`,
  )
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
  news brief [--since 24h] [--field finance]

环境变量：
  NEWS_MAX_ITEMS=20   每个来源单轮最多处理的文章数
  NEWS_DB_PATH        数据库路径，默认 .local/news.db`)
}

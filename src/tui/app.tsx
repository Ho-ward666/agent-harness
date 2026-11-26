import { Box, Text, useApp, useInput } from 'ink'
import React from 'react'
import { useEffect, useRef, useState } from 'react'
import type { NewsRuntime } from '../news/runtime.js'
import { buildBriefing, formatTime } from '../plugin/news-agent/index.js'
import type { StoredArticle } from '../plugin/news-store/index.js'
import { parseCommand } from './commands.js'
import { Cover } from './cover.js'

export interface AppProps {
  readonly runtime: NewsRuntime
  readonly askAgent: (question: string, onUpdate: (text: string) => void) => Promise<string>
  readonly cancelAgent: () => void
  readonly model: { readonly configured: boolean; readonly name: string }
}

const VISIBLE_ROWS = 8
const MAX_LOG = 6

export function App({ runtime, askAgent, cancelAgent, model }: AppProps) {
  const { exit } = useApp()
  const [articles, setArticles] = useState<StoredArticle[]>([])
  const [selected, setSelected] = useState(0)
  const [detail, setDetail] = useState<string | undefined>()
  const [log, setLog] = useState<string[]>(['就绪。输入 /help 查看命令。'])
  const [input, setInput] = useState('')
  const [busy, setBusy] = useState<string | undefined>()
  const [showCover, setShowCover] = useState(true)
  const controller = useRef<AbortController | undefined>(undefined)

  const reload = (sinceHours = 24, topic?: string) => {
    const rows = runtime.store.queryArticles({
      since: Date.now() - sinceHours * 60 * 60_000,
      ...(topic ? { topic } : {}),
      limit: 50,
    })
    setArticles(rows)
    setSelected((current) => Math.min(current, Math.max(rows.length - 1, 0)))
    return rows
  }

  const pushLog = (line: string) => {
    setLog((current) => [...current, line].slice(-MAX_LOG))
  }

  useEffect(() => {
    reload()
  }, [])

  useInput((value, key) => {
    if (key.ctrl && value === 'c') {
      if (busy) {
        controller.current?.abort()
        cancelAgent()
        setBusy(undefined)
        pushLog('已取消当前任务。')
      } else {
        exit()
      }
      return
    }
    if (busy) return
    if (showCover) {
      setShowCover(false)
      return
    }

    if (key.upArrow) {
      setSelected((current) => Math.max(current - 1, 0))
      return
    }
    if (key.downArrow) {
      setSelected((current) => Math.min(current + 1, Math.max(articles.length - 1, 0)))
      return
    }
    if (key.escape) {
      setDetail(undefined)
      setInput('')
      return
    }
    if (key.return) {
      if (input.trim().length === 0) {
        const article = articles[selected]
        if (article) setDetail(describeArticle(article))
        return
      }
      const line = input
      setInput('')
      void submit(line)
      return
    }
    if (key.backspace || key.delete) {
      setInput((current) => current.slice(0, -1))
      return
    }
    if (!key.ctrl && !key.meta && value) setInput((current) => current + value)
  }, { isActive: process.stdin.isTTY === true })

  async function submit(line: string): Promise<void> {
    const command = parseCommand(line)

    if (command.kind === 'ask') {
      if (!model.configured) {
        pushLog('未配置模型：在 .env 设置 NEWS_AGENT_API_KEY 后重启 TUI。')
        return
      }
      setBusy('Agent 分析中')
      try {
        const answer = await askAgent(command.text, (text) => setDetail(text))
        setDetail(answer)
        pushLog('Agent 已返回分析。')
      } catch (error) {
        pushLog(`Agent 失败：${messageOf(error)}`)
      } finally {
        setBusy(undefined)
      }
      return
    }

    switch (command.kind) {
      case 'help':
        setDetail(HELP)
        return
      case 'cover':
        setShowCover(true)
        return
      case 'quit':
        exit()
        return
      case 'news': {
        const hours = command.sinceHours ?? 24
        const rows = reload(hours, command.topic)
        pushLog(`已加载 ${rows.length} 篇（近 ${hours} 小时${command.topic ? `，主题 ${command.topic}` : ''}）。`)
        return
      }
      case 'sources': {
        setDetail(runtime.store.sourceHealth().map((health) =>
          `${health.source.enabled ? '●' : '○'} ${health.source.id} [${health.source.field}] `
          + `24h 文章 ${health.articles24h}，失败 ${health.failures24h}`
          + (health.lastError ? `，最近错误：${health.lastError}` : '')).join('\n'))
        return
      }
      case 'brief': {
        setDetail(buildBriefing(runtime.store, {
          sinceHours: 24,
          ...(command.field ? { field: command.field } : {}),
        }))
        return
      }
      case 'open': {
        const article = command.index === undefined ? articles[selected] : articles[command.index]
        if (article) setDetail(describeArticle(article))
        else pushLog('没有可打开的文章。')
        return
      }
      case 'refresh': {
        const target = command.target
        controller.current = new AbortController()
        setBusy(`采集 ${target ?? '全部启用来源'}`)
        try {
          const results = await runtime.refresh(target ? [target] : undefined, controller.current.signal)
          for (const result of results) {
            pushLog(`${result.status === 'failed' ? '✗' : '✓'} ${result.name} +${result.inserted} 新 / ${result.duplicates} 重复`)
          }
          reload()
        } catch (error) {
          pushLog(`刷新失败：${messageOf(error)}`)
        } finally {
          setBusy(undefined)
          controller.current = undefined
        }
        return
      }
      case 'cancel':
        controller.current?.abort()
        cancelAgent()
        setBusy(undefined)
        pushLog('已请求取消。')
        return
      default:
        pushLog(`未知命令：${command.name}。输入 /help 查看。`)
    }
  }

  const visible = articles.slice(
    Math.min(Math.max(selected - VISIBLE_ROWS + 2, 0), Math.max(articles.length - VISIBLE_ROWS, 0)),
    Math.min(Math.max(selected - VISIBLE_ROWS + 2, 0), Math.max(articles.length - VISIBLE_ROWS, 0)) + VISIBLE_ROWS,
  )
  const startIndex = visible.length > 0 ? articles.indexOf(visible[0]!) : 0
  const health = runtime.store.sourceHealth()
  const enabledCount = health.filter((item) => item.source.enabled).length
  const recentCount = runtime.store.countArticles(Date.now() - 86_400_000)

  if (showCover) {
    return <Cover sources={enabledCount} articles={recentCount} model={model} />
  }

  return (
    <Box flexDirection="column" paddingX={1}>
      <Text bold color="cyan">权威新闻 Agent</Text>
      <Text dimColor>
        {`来源 ${enabledCount}/${health.length} 启用 · 近 24h ${recentCount} 篇 · ${busy ?? '空闲'}`}
      </Text>

      <Box marginTop={1} flexDirection="column">
        {visible.length === 0 ? (
          <Text dimColor>暂无新闻。执行 /refresh 开始采集。</Text>
        ) : visible.map((article, offset) => {
          const index = startIndex + offset
          const active = index === selected
          return (
            <Text key={article.id} color={active ? 'cyan' : undefined} wrap="truncate">
              {`${active ? '›' : ' '} ${String(index + 1).padStart(2)} [${article.field}] ${truncate(article.title, 66)}`}
            </Text>
          )
        })}
      </Box>

      {detail ? (
        <Box marginTop={1} flexDirection="column" borderStyle="round" borderColor="gray" paddingX={1}>
          <Text wrap="wrap">{truncateLines(detail, 18)}</Text>
        </Box>
      ) : null}

      <Box marginTop={1} flexDirection="column">
        {log.map((line, index) => (
          <Text key={`${index}-${line}`} dimColor wrap="truncate">{`· ${line}`}</Text>
        ))}
      </Box>

      <Box marginTop={1}>
        <Text color="green">{'> '}</Text>
        <Text>{input}</Text>
        <Text dimColor>{busy ? ' …' : ''}</Text>
      </Box>
      <Text dimColor>↑↓ 选择 · Enter 打开/执行 · Esc 关闭 · Ctrl+C 取消</Text>
    </Box>
  )
}

const HELP = `命令：
/sources            来源健康状态
/refresh [ai|tech|finance|<id>]  增量采集
/news               重新加载近 24 小时新闻
/brief [ai|tech|finance]         生成带引用的简报
/open <序号>        查看文章详情
/cover              重新显示封面
/cancel             取消当前任务
/quit               退出
直接输入问题会交给 Agent 分析。`

function describeArticle(article: StoredArticle): string {
  return [
    article.title,
    `${article.sourceId} · ${formatTime(article.publishedAt ?? article.fetchedAt)} · ${article.field}`,
    article.canonicalUrl,
    '',
    (article.summary || article.content).slice(0, 900),
    article.topics.length > 0 ? `\n主题：${article.topics.join(', ')}` : '',
  ].filter(Boolean).join('\n')
}

function truncate(text: string, width: number): string {
  return text.length > width ? `${text.slice(0, width - 1)}…` : text
}

function truncateLines(text: string, lines: number): string {
  const all = text.split('\n')
  return all.length > lines ? `${all.slice(0, lines).join('\n')}\n…` : text
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

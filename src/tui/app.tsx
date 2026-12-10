import {
  Box,
  Static,
  Text,
  useApp,
  useBoxMetrics,
  useInput,
  useStdout,
  useWindowSize,
} from 'ink'
import type { DOMElement } from 'ink'
import React, { useEffect, useRef, useState } from 'react'
import type { NewsRuntime } from '../news/runtime.js'
import { buildBriefing, formatTime } from '../plugin/news-agent/index.js'
import type { StoredArticle } from '../plugin/news-store/index.js'
import { BigText } from './big-text.js'
import { parseCommand } from './commands.js'
import { COVER_PIXELS, resizePixels } from './cover-art.js'
import { InputBox } from './input-box.js'
import { cursorFromColumn } from './input-cursor.js'
import { parseMouseClick } from './mouse.js'
import { PixelArt } from './pixel.js'
import { formatToolActivity } from './tool-activity.js'
import type { ToolActivity } from './tool-activity.js'

export interface AppProps {
  readonly runtime: NewsRuntime
  readonly askAgent: (
    question: string,
    onAssistant: (text: string) => void,
    onTool: (activity: ToolActivity) => void,
  ) => Promise<string>
  readonly cancelAgent: () => void
  readonly model: {
    readonly configured: boolean
    readonly name: string
    readonly provider: string
    readonly choices: readonly string[]
  }
  readonly switchModel: (name: string) => { readonly ok: boolean; readonly error?: string }
}

interface Entry {
  readonly id: string
  readonly role: 'user' | 'assistant' | 'system' | 'tool'
  readonly text: string
}

const LIST_ROWS = 8
const PLACEHOLDER = '遇到问题，NaiWai一下'

export function App({ runtime, askAgent, cancelAgent, model, switchModel }: AppProps) {
  const { exit } = useApp()
  const { stdout } = useStdout()
  const columns = stdout?.columns ?? 80
  const rows = stdout?.rows ?? 24

  const [view, setView] = useState<'home' | 'chat'>('home')
  const [entries, setEntries] = useState<Entry[]>([])
  const [articles, setArticles] = useState<StoredArticle[]>([])
  const [selected, setSelected] = useState(0)
  const [mode, setMode] = useState<'chat' | 'list'>('chat')
  const [detail, setDetail] = useState<string | undefined>()
  const [mouseMode, setMouseMode] = useState(false)
  const [input, setInput] = useState('')
  const [cursor, setCursor] = useState(0)
  const [busy, setBusy] = useState<string | undefined>()
  const [elapsed, setElapsed] = useState(0)
  const [toolAge, setToolAge] = useState(0)
  const [toolCount, setToolCount] = useState(0)
  const [cursorOn, setCursorOn] = useState(true)
  const [modelName, setModelName] = useState(model.name)
  const controller = useRef<AbortController | undefined>(undefined)
  const counter = useRef(0)
  const busySince = useRef(0)
  const toolSince = useRef(0)
  const rootRef = useRef<DOMElement | null>(null)
  const inputRef = useRef<DOMElement | null>(null)
  const rootMetrics = useBoxMetrics(rootRef)
  const inputMetrics = useBoxMetrics(inputRef)
  const windowSize = useWindowSize()
  const inputValue = useRef('')
  const cursorIndex = useRef(0)

  const edit = (value: string, nextCursor: number) => {
    inputValue.current = value
    cursorIndex.current = nextCursor
    setInput(value)
    setCursor(nextCursor)
  }

  const push = (role: Entry['role'], text: string): void => {
    const id = `entry-${counter.current++}`
    setEntries((current) => [...current, { id, role, text }])
  }

  const reload = (sinceHours = 24): StoredArticle[] => {
    const rows = runtime.store.queryArticles({
      since: Date.now() - sinceHours * 60 * 60_000,
      limit: 50,
    })
    setArticles(rows)
    setSelected(0)
    return rows
  }

  useEffect(() => {
    reload()
  }, [])

  useEffect(() => {
    const timer = setInterval(() => setCursorOn((current) => !current), 530)
    return () => clearInterval(timer)
  }, [])

  useEffect(() => {
    if (!busy) {
      busySince.current = 0
      toolSince.current = 0
      setElapsed(0)
      setToolAge(0)
      return
    }
    if (busySince.current === 0) busySince.current = Date.now()
    const timer = setInterval(() => {
      setElapsed(Math.floor((Date.now() - busySince.current) / 1000))
      if (toolSince.current > 0) {
        setToolAge(Math.floor((Date.now() - toolSince.current) / 1000))
      }
    }, 1000)
    return () => clearInterval(timer)
  }, [busy !== undefined])

  useEffect(() => {
    if (!stdout || !process.stdin.isTTY || !mouseMode) return
    stdout.write('\x1b[?1000h\x1b[?1006h')
    return () => {
      stdout.write('\x1b[?1000l\x1b[?1006l')
    }
  }, [stdout, mouseMode])

  useEffect(() => {
    if (!process.stdin.isTTY) return
    const onClick = (chunk: Buffer | string) => {
      if (busy || !mouseMode) return
      const click = parseMouseClick(chunk.toString())
      if (!click) return
      setMouseMode(false)

      const boxWidth = Math.max(40, Math.min(columns - 4, 104))
      const available = Math.max(10, boxWidth - 8)
      const top = windowSize.rows - rootMetrics.height + inputMetrics.top
      const row = click.y - 1
      if (row < top || row >= top + Math.max(1, inputMetrics.height)) return

      const column = click.x - 1 - (inputMetrics.left + 4)
      edit(
        inputValue.current,
        cursorFromColumn(inputValue.current, cursorIndex.current, Math.max(0, column), available),
      )
    }
    process.stdin.on('data', onClick)
    return () => {
      process.stdin.off('data', onClick)
    }
  }, [
    busy,
    mouseMode,
    columns,
    windowSize.rows,
    rootMetrics.height,
    inputMetrics.top,
    inputMetrics.left,
    inputMetrics.height,
  ])

  useInput((value, key) => {
    if (key.ctrl && value === 'c') {
      if (busy) {
        controller.current?.abort()
        cancelAgent()
        setBusy(undefined)
        push('system', '已取消当前任务。')
      } else {
        exit()
      }
      return
    }
    if (busy) return

    if (key.ctrl && value === 'g') {
      setMouseMode((current) => !current)
      return
    }

    if (mode === 'list' && view === 'chat' && (key.upArrow || key.downArrow)) {
      const limit = Math.max(0, Math.min(articles.length, LIST_ROWS) - 1)
      setSelected((current) => key.upArrow
        ? Math.max(current - 1, 0)
        : Math.min(current + 1, limit))
      return
    }
    if (key.escape) {
      if (detail) setDetail(undefined)
      else if (view === 'chat') setView('home')
      edit('', 0)
      return
    }
    if (key.return) {
      if (inputValue.current.trim().length === 0) {
        if (mode === 'list') {
          const article = articles[selected]
          if (article) setDetail(describeArticle(article))
        }
        return
      }
      const line = inputValue.current
      edit('', 0)
      void submit(line)
      return
    }
    if (key.leftArrow) {
      edit(inputValue.current, Math.max(0, cursorIndex.current - 1))
      return
    }
    if (key.rightArrow) {
      edit(inputValue.current, Math.min(Array.from(inputValue.current).length, cursorIndex.current + 1))
      return
    }
    if (key.backspace) {
      const chars = Array.from(inputValue.current)
      if (cursorIndex.current > 0) {
        chars.splice(cursorIndex.current - 1, 1)
        edit(chars.join(''), cursorIndex.current - 1)
      }
      return
    }
    if (key.delete) {
      const chars = Array.from(inputValue.current)
      if (cursorIndex.current < chars.length) {
        chars.splice(cursorIndex.current, 1)
        edit(chars.join(''), cursorIndex.current)
      }
      return
    }
    if (!key.ctrl && !key.meta && value) {
      const chars = Array.from(inputValue.current)
      const insert = Array.from(value)
      chars.splice(cursorIndex.current, 0, ...insert)
      edit(chars.join(''), cursorIndex.current + insert.length)
    }
  }, { isActive: process.stdin.isTTY === true })

  async function submit(line: string): Promise<void> {
    const command = parseCommand(line)

    if (command.kind === 'ask') {
      setView('chat')
      setMode('chat')
      if (!model.configured) {
        push('system', '未配置模型：在 .env 填写 NEWS_AGENT_API_KEY 后重启 TUI。')
        return
      }
      push('user', command.text)
      setToolCount(0)
      setBusy('思考中')
      let sawAssistant = false
      try {
        const answer = await askAgent(command.text, (text) => {
          sawAssistant = true
          push('assistant', text)
        }, (activity) => {
          push('tool', formatToolActivity(activity))
          if (activity.phase === 'call') {
            setToolCount((current) => current + 1)
            toolSince.current = Date.now()
            setToolAge(0)
            setBusy(`调用 ${activity.name}`)
          } else {
            toolSince.current = 0
            setToolAge(0)
            setBusy('思考中')
          }
        })
        if (!sawAssistant) push('assistant', answer)
      } catch (error) {
        push('assistant', `请求失败：${messageOf(error)}`)
      } finally {
        setBusy(undefined)
      }
      return
    }

    switch (command.kind) {
      case 'quit':
        exit()
        return
      case 'home':
      case 'cover':
        setDetail(undefined)
        setView('home')
        return
      case 'model': {
        enterChat()
        if (!command.name) {
          push('system', [
            '可用模型：',
            ...model.choices.map((choice) => `${choice === modelName ? '●' : '○'} ${choice}`),
            '用法：/model <名称>',
          ].join('\n'))
          return
        }
        if (!model.configured) {
          push('system', '未配置模型 key，无法切换。')
          return
        }
        const switched = switchModel(command.name)
        if (switched.ok) {
          setModelName(command.name)
          push('system', `已切换模型：${command.name}`)
        } else {
          push('system', `切换失败：${switched.error ?? '未知错误'}`)
        }
        return
      }
      case 'help':
        enterChat()
        push('system', HELP)
        return
      case 'sources': {
        enterChat()
        push('system', runtime.store.sourceHealth().map((health) =>
          `${health.source.enabled ? '●' : '○'} ${health.source.id} [${health.source.field}] `
          + `24h ${health.articles24h} 篇，失败 ${health.failures24h}`
          + (health.lastError ? `，${health.lastError}` : '')).join('\n'))
        return
      }
      case 'news': {
        enterChat()
        setMode('list')
        const loaded = reload(command.sinceHours ?? 24)
        push('system', `已加载 ${loaded.length} 篇（近 ${command.sinceHours ?? 24} 小时）。`)
        return
      }
      case 'brief': {
        enterChat()
        push('assistant', buildBriefing(runtime.store, {
          sinceHours: 24,
          ...(command.field ? { field: command.field } : {}),
        }))
        return
      }
      case 'open': {
        enterChat()
        const article = command.index === undefined ? articles[selected] : articles[command.index]
        if (article) setDetail(describeArticle(article))
        else push('system', '没有可打开的文章。先执行 /news。')
        return
      }
      case 'refresh': {
        enterChat()
        const target = command.target
        controller.current = new AbortController()
        setBusy(`采集 ${target ?? '全部来源'}`)
        push('system', `开始采集 ${target ?? '全部启用来源'}…`)
        try {
          const results = await runtime.refresh(
            target ? [target] : undefined,
            controller.current.signal,
          )
          for (const result of results) {
            push('system', `${result.status === 'failed' ? '✗' : result.status === 'partial' ? '!' : '✓'} `
              + `${result.name} +${result.inserted} 新 / ${result.duplicates} 重复 / ${result.failed} 失败`)
          }
          reload()
        } catch (error) {
          push('system', `刷新失败：${messageOf(error)}`)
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
        push('system', '已请求取消。')
        return
      default:
        enterChat()
        push('system', `未知命令：${command.name}。输入 /help 查看。`)
    }
  }

  function enterChat(): void {
    setView('chat')
    setMode('chat')
  }

  const health = runtime.store.sourceHealth()
  const enabled = health.filter((item) => item.source.enabled).length
  const recent = runtime.store.countArticles(Date.now() - 86_400_000)
  const total = runtime.store.countArticles()
  const inputWidth = Math.max(40, Math.min(columns - 4, 104))

  function renderHome() {
    const innerWidth = Math.max(60, Math.min(columns - 2, 112))
    const showDetails = rows >= 21
    const maxMascotWidth = Math.max(0, rows - 8)
    let mascotWidth = Math.max(0, Math.min(pickMascotWidth(columns, rows), maxMascotWidth))
    if (mascotWidth > 0 && innerWidth - mascotWidth - 2 < 62) mascotWidth = 0
    const leftWidth = mascotWidth > 0 ? innerWidth - mascotWidth - 2 : innerWidth

    return (
      <Box ref={rootRef} flexDirection="column" paddingX={1} height={Math.max(12, rows - 1)}>
        <Box flexDirection="row" flexShrink={0}>
          <Box flexDirection="column" width={leftWidth} flexShrink={0}>
            <Box flexDirection="column" flexShrink={0}>
              <Text color="#3F3F46">{`┌${' '.repeat(Math.max(leftWidth - 2, 0))}┐`}</Text>
              <Box flexDirection="column" paddingX={1}>
                <Text color="#FFD95E">WELCOME TO</Text>
                <BigText text="NAIWA-NEWS" />
                <Text dimColor>Command-line interface</Text>
              </Box>
              <Text color="#3F3F46">{`└${' '.repeat(Math.max(leftWidth - 2, 0))}┘`}</Text>
            </Box>

            {showDetails ? (
              <Box marginTop={1} flexDirection="column" flexShrink={0}>
                <Text>NAIWA-NEWS 汇总 AI、科技与金融的权威新闻：先给结论，再给来源。</Text>
                <Box marginTop={1} flexDirection="column">
                  <Text color="#7CC576">{`● 已启用 ${enabled} 个来源 · 近 24 小时 ${recent} 篇`}</Text>
                  <Text color={model.configured ? '#7CC576' : undefined} dimColor={!model.configured}>
                    {model.configured
                      ? `● 模型 ${modelName} · ${model.provider}`
                      : '○ 模型未配置，填写 key 后启用问答'}
                  </Text>
                </Box>
                <Text dimColor>{`~/agent-harness · 累计 ${total} 篇`}</Text>
              </Box>
            ) : rows >= 14 ? (
              <Box marginTop={1} flexShrink={0}>
                <Text color="#7CC576">
                  {`● ${enabled} 个来源 · 近 24 小时 ${recent} 篇 · ${modelName}`}
                </Text>
              </Box>
            ) : null}
          </Box>

          {mascotWidth > 0 ? (
            <Box marginLeft={2} flexShrink={0}>
              <PixelArt pixels={resizePixels(COVER_PIXELS, mascotWidth)} />
            </Box>
          ) : null}
        </Box>

        <Box flexGrow={1} />

        <Box ref={inputRef} marginTop={1} flexShrink={0}>
          <InputBox
            value={input}
            cursor={cursor}
            placeholder={PLACEHOLDER}
            width={inputWidth}
            cursorOn={cursorOn}
            {...(busy ? { busy: `${busy}${toolAge > 0 ? ` ${toolAge}s` : ''}` } : {})}
          />
        </Box>
        <Text dimColor>
          {`Ctrl+C 退出 · /help 命令 · Ctrl+G 鼠标定位${mouseMode ? '（开）' : ''} · 输入问题直接对话`}
        </Text>
      </Box>
    )
  }

  return (
    <>
      <Static items={entries}>
        {(entry) => (
          <Box key={entry.id} paddingX={1}>
            <EntryLine entry={entry} />
          </Box>
        )}
      </Static>
      {view === 'home' ? renderHome() : renderChat()}
    </>
  )

  function renderChat() {
    return (
      <Box ref={rootRef} flexDirection="column" paddingX={1}>
        <Box>
          <Text bold color="#FFD95E">NAIWA-NEWS</Text>
          <Text dimColor>
            {`  ${enabled} sources · ${recent} in 24h · ${busy ?? 'idle'}`
              + (busy
                ? ` · ${elapsed}s · 工具 ${toolCount}${toolAge > 0 ? ` · 等待 ${toolAge}s` : ''}`
                : '')}
          </Text>
        </Box>

        <Box flexDirection="column" marginTop={1}>
          {mode === 'list' ? renderList() : entries.length === 0 ? (
            <Text dimColor>还没有对话。输入问题，或 /news 查看已采集新闻。</Text>
          ) : null}
        </Box>

        {detail ? (
          <Box
            marginTop={1}
            borderStyle="round"
            borderColor="#6F6F6F"
            paddingX={1}
            flexDirection="column"
          >
            <Text wrap="wrap">{truncateLines(detail, 10)}</Text>
          </Box>
        ) : null}

        <Box ref={inputRef} marginTop={1}>
          <InputBox
            value={input}
            cursor={cursor}
            placeholder={PLACEHOLDER}
            width={inputWidth}
            cursorOn={cursorOn}
            {...(busy ? { busy } : {})}
          />
        </Box>
        <Text dimColor>
          {mode === 'list'
            ? '↑↓ 选择 · Enter 打开 · Esc 返回首页'
            : `Ctrl+C 退出 · Esc 返回首页 · Ctrl+G 鼠标定位${mouseMode ? '（开）' : ''} · /help 命令`}
        </Text>
      </Box>
    )
  }

  function renderList() {
    if (articles.length === 0) {
      return <Text dimColor>暂无新闻。执行 /refresh 采集，或切换到首页。</Text>
    }
    return [
      <Text key="title" bold color="#FFD95E">{`近 24 小时 · ${articles.length} 篇`}</Text>,
      ...articles.slice(0, LIST_ROWS).map((article, index) => (
        <Text key={article.id} color={index === selected ? '#FFD95E' : undefined} wrap="truncate">
          {`${index === selected ? '›' : ' '} ${String(index + 1).padStart(2)} `
            + `[${article.field}] ${truncate(article.title, Math.max(30, columns - 24))}`}
        </Text>
      )),
    ]
  }
}

const HELP = `命令：
/news [--since 24h] [--topic chips]  加载新闻列表
/brief [ai|tech|finance]             生成带来源的简报
/sources                             来源健康状态
/refresh [ai|tech|finance|<id>]      增量采集
/open <序号>                         查看文章详情
/model [名称]                        查看或切换模型
/home                                返回欢迎页（/cover 同义）
/cancel                              取消当前任务
/quit                                退出
直接输入问题会交给 Agent 分析。`

function EntryLine({ entry, maxLines }: {
  readonly entry: Entry
  readonly maxLines?: number
}) {
  return (
    <Box marginBottom={1}>
      {entry.role === 'user' ? (
        <Text><Text color="#FFD95E">{'> '}</Text>{entry.text}</Text>
      ) : entry.role === 'assistant' ? (
        <Text wrap="wrap">
          {maxLines === undefined ? entry.text || '…' : truncateLines(entry.text || '…', maxLines)}
        </Text>
      ) : entry.role === 'tool' ? (
        <Text color="#7CC576" wrap="wrap">{truncateLines(entry.text, 2)}</Text>
      ) : (
        <Text dimColor wrap="wrap">{truncateLines(entry.text, 8)}</Text>
      )}
    </Box>
  )
}

function pickMascotWidth(columns: number, rows: number): number {
  if (rows >= 40 && columns >= 110) return 30
  if (rows >= 34 && columns >= 100) return 28
  if (rows >= 28 && columns >= 90) return 24
  if (rows >= 20 && columns >= 80) return 18
  return 0
}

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

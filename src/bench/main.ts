import { writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { AgentLoop } from '../core/agent-loop/index.js'
import { AgentRegistry } from '../core/agent/index.js'
import { SessionStore } from '../core/session/index.js'
import type { Session } from '../core/session/index.js'
import { SystemPrompt } from '../core/system-prompt/index.js'
import { ToolRegistry } from '../core/tools/index.js'
import { OpenAiLlmAdapter } from '../plugin/news-agent/openai.js'
import { WebFetchPlugin } from '../plugin/webfetch/index.js'
import { WebSearchPlugin } from '../plugin/web-search/index.js'
import { loadDotEnv } from '../utils/env.js'
import { debugLog, loggedFetch } from './debug.js'
import { BENCH_SYSTEM_PROMPT } from './prompt.js'
import { createBenchFetch } from './proxy.js'
import { buildTrace, formatResult, parseArgs } from './protocol.js'
import { retryFetch } from './retry.js'
import { verifyAnswer } from './verify.js'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..')

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2))
  loadDotEnv(join(ROOT, '.env'))
  const platformFetch = loggedFetch(retryFetch(createBenchFetch()), 'llm')
  debugLog('start', {
    pid: process.pid,
    cwd: process.cwd(),
    baseUrl: new URL(args.baseUrl).origin,
    proxied: Boolean(process.env.HTTPS_PROXY ?? process.env.HTTP_PROXY),
  })
  debugLog('prompt', {
    text: args.prompt.length > 6_000 ? `${args.prompt.slice(0, 6_000)}…` : args.prompt,
  })

  const sessions = new SessionStore()
  const systemPrompt = new SystemPrompt()
  const tools = new ToolRegistry()
  const webSearch = new WebSearchPlugin({
    rejectDuplicates: true,
    compact: true,
    defaultLimit: 5,
    maxLimit: 5,
  })
  const webFetch = new WebFetchPlugin({
    rejectDuplicates: true,
    compact: true,
    defaultMaxChars: 4_000,
  })
  const model = await resolveModel(args.baseUrl, args.apiKey, platformFetch)
  debugLog('model', { model })
  const llm = new OpenAiLlmAdapter({
    apiKey: args.apiKey,
    baseUrl: args.baseUrl,
    model,
    fetchImpl: platformFetch,
    vision: true,
  })

  systemPrompt.section({
    name: 'bench/agent',
    order: 0,
    text: BENCH_SYSTEM_PROMPT,
  })
  const hints = benchPromptHints(args.prompt)
  if (hints) {
    systemPrompt.section({
      name: 'bench/hints',
      order: 10,
      text: hints,
    })
  }

  const preflight = args.prompt.includes('runner-preflight.png')
  const loop = new AgentLoop(sessions, {
    llm,
    systemPrompt,
    tools,
    maxSteps: positiveEnv('HARNESS_BENCH_MAX_STEPS', preflight ? 8 : 16),
    maxToolCalls: positiveEnv('HARNESS_BENCH_MAX_TOOL_CALLS', preflight ? 8 : 12),
    finalizeOnBudget: true,
    finalizeInstruction:
      '检索预算已用尽。不要调用工具，基于已有证据直接作答。严格遵守题目要求的输出格式；'
      + '题目要求只返回某格式时，只输出该格式本身，不要解释、来源或 Markdown。',
    maxTurnMs: positiveEnv('HARNESS_BENCH_TURN_MS', preflight ? 50_000 : 130_000),
  })
  const agents = new AgentRegistry(loop)
  const handle = await agents.create({
    sessionId: `bench-${process.pid}`,
    setup(agent) {
      webSearch.install(tools, agent.scope)
      webFetch.install(tools, agent.scope)
    },
  })
  handle.agent.session.subscribe((event) => {
    if (event.type === 'step/start') debugLog('step', { step: event.step })
    else if (event.type === 'tool/call') {
      debugLog('tool:call', { name: event.call.name, arguments: event.call.arguments })
    }
    else if (event.type === 'tool/result') {
      debugLog('tool:result', {
        name: event.result.name,
        isError: event.result.isError,
        length: event.result.content.length,
      })
    } else if (event.type === 'assistant/message') {
      debugLog('assistant', { length: event.message.content.length })
    } else if (event.type === 'turn/end') {
      debugLog('turn:end', { reason: event.reason ?? null })
    }
  })

  let answer: string | undefined
  let trace = ''
  try {
    debugLog('agent:start')
    await handle.agent.followup(args.prompt)
    await handle.agent.whenIdle()
    answer = lastAssistant(handle.agent.session)
    trace = buildTrace(handle.agent.session)
      .map((record) => JSON.stringify(record))
      .join('\n')
    if (answer && !preflight) {
      answer = await verifyAnswer(llm, handle.agent.session, args.prompt, answer)
    }
  } finally {
    await handle.dispose()
  }

  if (!answer) throw new Error('Agent produced no answer')
  debugLog('agent:done', { answerLength: answer.length })
  debugLog('answer', { text: answer.length > 4_000 ? `${answer.slice(0, 4_000)}…` : answer })

  const tracePath = resolve(process.cwd(), 'harness-trace.jsonl')
  writeFileSync(tracePath, `${trace}\n`, 'utf8')
  console.log(formatResult({ answer, outputs: [], trace: tracePath }))
}

async function resolveModel(baseUrl: string, apiKey: string, fetchImpl: typeof fetch): Promise<string> {
  const override = process.env.HARNESS_BENCH_MODEL?.trim()
  if (override) return override

  try {
    debugLog('models:start')
    const response = await fetchImpl(`${baseUrl.replace(/\/+$/, '')}/models`, {
      headers: { authorization: `Bearer ${apiKey}` },
      signal: AbortSignal.timeout(3_000),
    })
    if (response.ok) {
      const payload = await response.json() as { data?: { id?: unknown }[] }
      const id = payload.data?.find((item) => typeof item.id === 'string' && item.id.trim())?.id
      debugLog('models:done', { status: response.status, found: typeof id === 'string' })
      if (typeof id === 'string') return id.trim()
    } else {
      debugLog('models:done', { status: response.status, found: false })
    }
  } catch (error) {
    debugLog('models:error', {
      message: error instanceof Error ? error.message : String(error),
    })
    // The benchmark proxy may not expose /models; the platform still chooses the model.
  }

  return 'harness-bench'
}

function lastAssistant(session: Session): string | undefined {
  const events = session.snapshot()
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const event = events[index]
    if (event?.type === 'assistant/message' && event.message.content.trim()) {
      return event.message.content.trim()
    }
  }
  return undefined
}

function positiveEnv(name: string, fallback: number): number {
  const value = Number(process.env[name])
  return Number.isFinite(value) && value > 0 ? value : fallback
}

function benchPromptHints(prompt: string): string {
  const hints: string[] = []
  if (/(截至|截止|as of)/i.test(prompt) && /(多少|数量|回答数|粉丝|关注|赞同|排名|价格)/.test(prompt)) {
    hints.push(
      '这是截止日期统计题：搜索词必须包含完整截止日期，并搜索与日期匹配的旧快照或归档，不要直接采用当前主页的最大值。'
      + '看到个人主页 URL 后提取 /people/<handle> 的 handle，再用不带引号的“姓名 handle 指标 YYYY年MM月DD日 平台”补搜一次；'
      + '社交主页统计同时搜索 asks、answers 子页，并用赞同数/时间判断快照先后。'
      + '累计量随时间增长；有多个候选值时优先采用较旧/较低快照，而不是当前最大快照。',
    )
  }
  if (/学历/.test(prompt)) {
    hints.push('这是学历题：按教育层级回答；本科在读回答本科/学士，不要推断成高中或只写年级。')
  }
  if (/(最早.*提出|提出者|起源|出处)/.test(prompt)) {
    hints.push('这是出处/提出者题：确认整句或整个观点的归属，不要把相邻子概念的提出者拼成整句作者。')
  }
  if (/(业绩|财报|财务|营收|收入|利润|亏损|开支|费用|成本|资产|负债|现金流|美元|港元|人民币|million|thousand|billion)/i.test(prompt)) {
    hints.push(
      '这是财务/金额题：优先官方新闻稿或财报摘要表，核对指标行名、本期/上期、币种和单位；'
      + '至少用第二个来源复核，不要把相邻行或上期值当作答案。',
    )
  }
  return hints.join('\n')
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error)
  debugLog('fatal', { message })
  console.error(message)
  process.exitCode = 1
})

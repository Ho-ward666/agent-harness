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
import { BENCH_SYSTEM_PROMPT } from './prompt.js'
import { installBenchProxy } from './proxy.js'
import { buildTrace, formatResult, parseArgs } from './protocol.js'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..')

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2))
  loadDotEnv(join(ROOT, '.env'))
  installBenchProxy()

  const sessions = new SessionStore()
  const systemPrompt = new SystemPrompt()
  const tools = new ToolRegistry()
  const webSearch = new WebSearchPlugin()
  const webFetch = new WebFetchPlugin()
  const model = await resolveModel(args.baseUrl, args.apiKey)
  const llm = new OpenAiLlmAdapter({
    apiKey: args.apiKey,
    baseUrl: args.baseUrl,
    model,
  })

  systemPrompt.section({
    name: 'bench/agent',
    order: 0,
    text: BENCH_SYSTEM_PROMPT,
  })

  const loop = new AgentLoop(sessions, {
    llm,
    systemPrompt,
    tools,
    maxSteps: positiveEnv('HARNESS_BENCH_MAX_STEPS', 24),
    maxToolCalls: positiveEnv('HARNESS_BENCH_MAX_TOOL_CALLS', 40),
    finalizeOnBudget: true,
    maxTurnMs: positiveEnv('HARNESS_BENCH_TURN_MS', 140_000),
  })
  const agents = new AgentRegistry(loop)
  const handle = await agents.create({
    sessionId: `bench-${process.pid}`,
    setup(agent) {
      webSearch.install(tools, agent.scope)
      webFetch.install(tools, agent.scope)
    },
  })

  let answer: string | undefined
  let trace = ''
  try {
    await handle.agent.followup(args.prompt)
    await handle.agent.whenIdle()
    answer = lastAssistant(handle.agent.session)
    trace = buildTrace(handle.agent.session)
      .map((record) => JSON.stringify(record))
      .join('\n')
  } finally {
    await handle.dispose()
  }

  if (!answer) throw new Error('Agent produced no answer')

  const tracePath = resolve(process.cwd(), 'harness-trace.jsonl')
  writeFileSync(tracePath, `${trace}\n`, 'utf8')
  console.log(formatResult({ answer, outputs: [], trace: tracePath }))
}

async function resolveModel(baseUrl: string, apiKey: string): Promise<string> {
  const override = process.env.HARNESS_BENCH_MODEL?.trim()
  if (override) return override

  try {
    const response = await fetch(`${baseUrl.replace(/\/+$/, '')}/models`, {
      headers: { authorization: `Bearer ${apiKey}` },
      signal: AbortSignal.timeout(3_000),
    })
    if (response.ok) {
      const payload = await response.json() as { data?: { id?: unknown }[] }
      const id = payload.data?.find((item) => typeof item.id === 'string' && item.id.trim())?.id
      if (typeof id === 'string') return id.trim()
    }
  } catch {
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

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error))
  process.exitCode = 1
})

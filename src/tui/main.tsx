import { mkdirSync } from 'node:fs'
import { render } from 'ink'
import React from 'react'
import { AgentLoop } from '../core/agent-loop/index.js'
import { AgentRegistry } from '../core/agent/index.js'
import type { AgentHandle } from '../core/agent/index.js'
import { SwitchableLlmAdapter } from '../core/llm/index.js'
import { SessionStore } from '../core/session/index.js'
import { SystemPrompt } from '../core/system-prompt/index.js'
import { ToolRegistry } from '../core/tools/index.js'
import { NewsRuntime } from '../news/runtime.js'
import {
  RESEARCHER_PROMPT,
  createNewsLlm,
  resolveModelChoices,
  resolveModelConfig,
} from '../plugin/news-agent/index.js'
import { WebFetchPlugin } from '../plugin/webfetch/index.js'
import { WebSearchPlugin } from '../plugin/web-search/index.js'
import { loadDotEnv } from '../utils/env.js'
import { App } from './app.js'
import { assistantTextSince } from './assistant-text.js'
import { describeToolCall, describeToolResult } from './tool-activity.js'
import type { ToolActivity } from './tool-activity.js'

loadDotEnv()
mkdirSync('.local', { recursive: true })

const runtime = new NewsRuntime({
  storeOptions: { path: process.env.NEWS_DB_PATH ?? '.local/news.db' },
})
const sessions = new SessionStore()
const systemPrompt = new SystemPrompt()
const tools = new ToolRegistry()
const webSearch = new WebSearchPlugin()
const webFetch = new WebFetchPlugin()
const model = resolveModelConfig()
const modelChoices = resolveModelChoices()
const llm = new SwitchableLlmAdapter(createNewsLlm())
const maxSteps = Number(process.env.AGENT_MAX_STEPS) || 24
const maxToolCalls = Number(process.env.AGENT_MAX_TOOL_CALLS) || 50
const maxTurnMs = Number(process.env.AGENT_MAX_TURN_MS) || 180_000

systemPrompt.section({
  name: 'identity',
  order: 0,
  text: '你是运行在终端里的通用网络研究 Agent。使用 web_search 并行检索多个后端并融合结果，'
    + '再用 web_fetch 打开关键来源核实原文；预算上限 50 次工具调用，但应优先用 2-4 次搜索、3-6 次抓取完成，拿到证据即作答，'
    + '不要用同义词反复搜索。查梗、口语或社群用法时，用 site 参数定向检索知乎、小红书、微博、豆瓣、B 站。',
})
systemPrompt.section({
  name: 'research/rules',
  order: 100,
  text: RESEARCHER_PROMPT,
})

const loop = new AgentLoop(sessions, {
  llm,
  systemPrompt,
  tools,
  maxSteps,
  maxToolCalls,
  finalizeOnBudget: true,
  maxTurnMs,
})
const agents = new AgentRegistry(loop)

let handle = await createAgent()

async function createAgent(): Promise<AgentHandle> {
  return agents.create({
    sessionId: `tui-${Date.now()}`,
    setup(agent) {
      webSearch.install(tools, agent.scope)
      webFetch.install(tools, agent.scope)
    },
  })
}

async function askAgent(
  question: string,
  onUpdate: (text: string) => void,
  onTool: (activity: ToolActivity) => void,
): Promise<string> {
  const session = handle.agent.session
  const since = session.snapshot().length
  const unsubscribe = session.subscribe((event) => {
    if (event.seq < since) return
    if (event.type === 'tool/call') {
      onTool({
        phase: 'call',
        name: event.call.name,
        detail: describeToolCall(event.call.name, event.call.arguments),
      })
    } else if (event.type === 'tool/result') {
      onTool({
        phase: 'result',
        name: event.result.name,
        detail: describeToolResult(event.result.name, event.result.content, event.result.isError),
        ...(event.result.isError ? { failed: true } : {}),
      })
    } else if (
      event.type === 'turn/end'
      && (event.reason === 'max-steps' || event.reason === 'tool-budget' || event.reason === 'turn-timeout')
    ) {
      onTool({
        phase: 'result',
        name: 'agent',
        detail: '检索预算或时间用尽且自动收尾失败，结论可能不完整',
        failed: true,
      })
    }
  })

  const timer = setInterval(() => {
    const text = assistantTextSince(session, since)
    if (text) onUpdate(`${text}\n\n…（运行中）`)
  }, 200)

  try {
    await handle.agent.followup(question)
    return assistantTextSince(session, since) ?? 'Agent 没有返回内容。'
  } finally {
    clearInterval(timer)
    unsubscribe()
  }
}

async function resetAgent(): Promise<void> {
  handle.agent.cancel()
  await handle.dispose()
  handle = await createAgent()
}

function switchModel(name: string): { readonly ok: boolean; readonly error?: string } {
  if (!model.apiKey) return { ok: false, error: '未配置模型 key' }
  try {
    llm.set(createNewsLlm({ model: name }))
    return { ok: true }
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) }
  }
}

const instance = render(
  <App
    runtime={runtime}
    askAgent={askAgent}
    cancelAgent={() => { void resetAgent() }}
    model={{
      configured: Boolean(model.apiKey),
      name: model.model,
      provider: model.provider,
      choices: modelChoices,
    }}
    switchModel={switchModel}
  />,
)

await instance.waitUntilExit()
await handle.dispose()
runtime.close()

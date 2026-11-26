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
  NewsAgentPlugin,
  createNewsLlm,
  resolveModelChoices,
  resolveModelConfig,
} from '../plugin/news-agent/index.js'
import { loadDotEnv } from '../utils/env.js'
import { App } from './app.js'

loadDotEnv()
mkdirSync('.local', { recursive: true })

const runtime = new NewsRuntime({
  storeOptions: { path: process.env.NEWS_DB_PATH ?? '.local/news.db' },
})
const sessions = new SessionStore()
const systemPrompt = new SystemPrompt()
const tools = new ToolRegistry()
const plugin = new NewsAgentPlugin({ runtime })
const model = resolveModelConfig()
const modelChoices = resolveModelChoices()
const llm = new SwitchableLlmAdapter(createNewsLlm())

systemPrompt.section({
  name: 'identity',
  order: 0,
  text: '你是运行在终端里的权威新闻研究员，帮助用户跟踪 AI、科技与金融领域的可溯源信息。',
})

const loop = new AgentLoop(sessions, {
  llm,
  systemPrompt,
  tools,
  maxSteps: 6,
})
const agents = new AgentRegistry(loop)

let handle = await createAgent()

async function createAgent(): Promise<AgentHandle> {
  return agents.create({
    sessionId: `tui-${Date.now()}`,
    setup(agent) {
      plugin.install(tools, systemPrompt, agent.scope)
    },
  })
}

function latestAssistant(): string | undefined {
  return [...handle.agent.session.deriveMessages()]
    .reverse()
    .find((message) => message.role === 'assistant')
    ?.content
}

async function askAgent(question: string, onUpdate: (text: string) => void): Promise<string> {
  const timer = setInterval(() => {
    const text = latestAssistant()
    if (text) onUpdate(`${text}\n\n…（运行中）`)
  }, 200)

  try {
    await handle.agent.followup(question)
    return latestAssistant() ?? 'Agent 没有返回内容。'
  } finally {
    clearInterval(timer)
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

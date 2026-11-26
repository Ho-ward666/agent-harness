import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import type { IncomingMessage } from 'node:http'
import type { AddressInfo } from 'node:net'
import test from 'node:test'
import { AgentLoop } from '../src/core/agent-loop/index.js'
import { AgentRegistry } from '../src/core/agent/index.js'
import { SessionStore } from '../src/core/session/index.js'
import { SystemPrompt } from '../src/core/system-prompt/index.js'
import { ToolRegistry, defineTool } from '../src/core/tools/index.js'
import {
  AnthropicLlmAdapter,
  resolveModelConfig,
} from '../src/plugin/news-agent/index.js'

interface Block {
  readonly type: string
  readonly text?: string
  readonly id?: string
  readonly name?: string
  readonly tool_use_id?: string
  readonly content?: string
  readonly input?: unknown
}

interface MessagesBody {
  readonly model?: string
  readonly max_tokens?: number
  readonly system?: string
  readonly messages?: readonly { readonly role: string; readonly content: string | readonly Block[] }[]
  readonly tools?: readonly {
    readonly name?: string
    readonly input_schema?: {
      readonly properties?: Record<string, { type?: string }>
      readonly required?: readonly string[]
    }
  }[]
}

async function readJson(request: IncomingMessage): Promise<MessagesBody> {
  const chunks: Buffer[] = []
  for await (const chunk of request) chunks.push(chunk as Buffer)
  return JSON.parse(Buffer.concat(chunks).toString('utf8')) as MessagesBody
}

test('Anthropic adapter replays tool_use and tool_result blocks', async () => {
  const bodies: MessagesBody[] = []
  const paths: string[] = []

  const server = createServer(async (request, response) => {
    const body = await readJson(request)
    bodies.push(body)
    paths.push(request.url ?? '')
    response.writeHead(200, { 'content-type': 'application/json' })

    if (bodies.length === 1) {
      response.end(JSON.stringify({
        content: [{ type: 'tool_use', id: 'tu_1', name: 'echo_tool', input: { value: 'hi' } }],
      }))
      return
    }
    response.end(JSON.stringify({
      content: [{ type: 'text', text: '依据工具结果：echo:hi' }],
    }))
  })

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo

  const sessions = new SessionStore()
  const systemPrompt = new SystemPrompt()
  const tools = new ToolRegistry()
  systemPrompt.section({ name: 'identity', order: 0, text: 'news researcher' })
  tools.register(defineTool({
    name: 'echo_tool',
    description: 'Echo a value.',
    parameters: { value: { type: 'string', required: true } },
    execute(args: { value: string }) {
      return `echo:${args.value}`
    },
  }))

  const llm = new AnthropicLlmAdapter({
    apiKey: 'gateway-token',
    model: 'glm-5.3-flash',
    baseUrl: `http://127.0.0.1:${port}`,
    maxTokens: 2048,
  })
  const agents = new AgentRegistry(new AgentLoop(sessions, { llm, systemPrompt, tools }))
  const handle = await agents.create({ sessionId: 'anthropic-1' })

  try {
    await handle.agent.followup('你好')
    assert.equal(handle.agent.session.deriveMessages().at(-1)?.content, '依据工具结果：echo:hi')

    assert.deepEqual(paths, ['/v1/messages', '/v1/messages'])
    assert.equal(bodies[0]?.model, 'glm-5.3-flash')
    assert.equal(bodies[0]?.max_tokens, 2048)
    assert.equal(bodies[0]?.system, 'news researcher')
    assert.equal(bodies[0]?.tools?.[0]?.name, 'echo_tool')
    assert.equal(bodies[0]?.tools?.[0]?.input_schema?.properties?.value?.type, 'string')
    assert.deepEqual(bodies[0]?.tools?.[0]?.input_schema?.required, ['value'])

    const assistant = bodies[1]?.messages?.find((message) => message.role === 'assistant')
    assert.ok(Array.isArray(assistant?.content))
    assert.equal((assistant?.content as readonly Block[])[0]?.id, 'tu_1')

    const toolResult = bodies[1]?.messages?.find((message) =>
      Array.isArray(message.content)
      && (message.content as readonly Block[]).some((block) => block.type === 'tool_result'))
    assert.ok(toolResult)
    const block = (toolResult.content as readonly Block[])[0]
    assert.equal(block?.tool_use_id, 'tu_1')
    assert.equal(block?.content, 'echo:hi')
  } finally {
    await handle.dispose()
    server.close()
  }
})

test('resolveModelConfig detects Anthropic gateways from Claude Code env', () => {
  const keys = [
    'NEWS_AGENT_PROVIDER', 'NEWS_AGENT_API_KEY', 'NEWS_AGENT_MODEL', 'NEWS_AGENT_BASE_URL',
    'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_BASE_URL', 'ANTHROPIC_MODEL', 'OPENAI_API_KEY',
  ] as const
  const saved = new Map(keys.map((key) => [key, process.env[key]]))

  try {
    for (const key of keys) delete process.env[key]
    process.env.ANTHROPIC_AUTH_TOKEN = 'gateway-token'
    process.env.ANTHROPIC_BASE_URL = 'http://gateway.local:3000'
    process.env.ANTHROPIC_MODEL = 'deepseek-v4.1-flash'

    const config = resolveModelConfig()
    assert.equal(config.provider, 'anthropic')
    assert.equal(config.apiKey, 'gateway-token')
    assert.equal(config.baseUrl, 'http://gateway.local:3000')
    assert.equal(config.model, 'deepseek-v4.1-flash')

    process.env.NEWS_AGENT_PROVIDER = 'openai'
    process.env.OPENAI_API_KEY = 'openai-key'
    assert.equal(resolveModelConfig().provider, 'openai')
  } finally {
    for (const key of keys) {
      const value = saved.get(key)
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  }
})

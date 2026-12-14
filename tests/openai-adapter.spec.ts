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
import { OpenAiLlmAdapter } from '../src/plugin/news-agent/index.js'

interface ChatBody {
  readonly model?: string
  readonly messages?: readonly {
    readonly content?: string | readonly {
      readonly type?: string
      readonly text?: string
      readonly image_url?: { readonly url?: string }
    }[]
  }[]
  readonly tools?: readonly { readonly function?: { readonly name?: string } }[]
}

async function readJson(request: IncomingMessage): Promise<ChatBody> {
  const chunks: Buffer[] = []
  for await (const chunk of request) chunks.push(chunk as Buffer)
  return JSON.parse(Buffer.concat(chunks).toString('utf8')) as ChatBody
}

test('OpenAI adapter sends tools, replays results and returns the answer', async () => {
  const bodies: ChatBody[] = []
  const authorizations: (string | undefined)[] = []

  const server = createServer(async (request, response) => {
    const body = await readJson(request)
    bodies.push(body)
    authorizations.push(request.headers.authorization)
    response.writeHead(200, { 'content-type': 'application/json' })

    if (bodies.length === 1) {
      response.end(JSON.stringify({
        choices: [{
          message: {
            content: null,
            tool_calls: [{
              id: 'call_1',
              type: 'function',
              function: { name: 'echo_tool', arguments: '{"value":"hi"}' },
            }],
          },
        }],
      }))
      return
    }
    response.end(JSON.stringify({
      choices: [{ message: { content: '依据工具结果：echo:hi' } }],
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

  const llm = new OpenAiLlmAdapter({
    apiKey: 'test-key',
    model: 'test-model',
    baseUrl: `http://127.0.0.1:${port}/v1`,
  })
  const agents = new AgentRegistry(new AgentLoop(sessions, { llm, systemPrompt, tools }))
  const handle = await agents.create({ sessionId: 'adapter-1' })

  try {
    await handle.agent.followup('你好')
    const last = handle.agent.session.deriveMessages().at(-1)
    assert.equal(last?.role, 'assistant')
    assert.equal(last?.content, '依据工具结果：echo:hi')

    assert.equal(bodies[0]?.model, 'test-model')
    assert.equal(authorizations[0], 'Bearer test-key')
    assert.equal(bodies[0]?.tools?.[0]?.function?.name, 'echo_tool')
    assert.ok(
      bodies[1]?.messages?.some((message) =>
        typeof message.content === 'string' && message.content.includes('echo:hi')),
    )
  } finally {
    await handle.dispose()
    server.close()
  }
})

test('OpenAI adapter converts Markdown images to image_url parts when vision is enabled', async () => {
  let seen: ChatBody | undefined
  const server = createServer(async (request, response) => {
    seen = await readJson(request)
    response.writeHead(200, { 'content-type': 'application/json' })
    response.end(JSON.stringify({ choices: [{ message: { content: '3' } }] }))
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo

  const llm = new OpenAiLlmAdapter({
    apiKey: 'test-key',
    model: 'test-model',
    baseUrl: `http://127.0.0.1:${port}/v1`,
    vision: true,
  })

  try {
    await llm.complete({
      agentId: 'a',
      step: 1,
      system: 's',
      messages: [{
        id: 'm1',
        role: 'user',
        content: '数骰子 ![附件 1](https://example.com/dice.png)',
        createdAt: Date.now(),
      }],
      tools: [],
      toolResults: [],
      signal: new AbortController().signal,
    })

    const content = seen?.messages?.at(-1)?.content
    assert.ok(Array.isArray(content))
    assert.deepEqual(content?.find((part) => part.type === 'image_url')?.image_url, {
      url: 'https://example.com/dice.png',
    })
  } finally {
    server.close()
  }
})

test('OpenAI adapter surfaces HTTP errors with status and body', async () => {
  const server = createServer((request, response) => {
    request.resume()
    response.writeHead(401, { 'content-type': 'application/json' })
    response.end('{"error":"invalid api key"}')
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo

  const llm = new OpenAiLlmAdapter({
    apiKey: 'bad-key',
    model: 'test-model',
    baseUrl: `http://127.0.0.1:${port}/v1`,
  })

  try {
    await assert.rejects(
      llm.complete({
        agentId: 'a',
        step: 1,
        system: 's',
        messages: [],
        tools: [],
        toolResults: [],
        signal: new AbortController().signal,
      }),
      /401.*invalid api key/,
    )
  } finally {
    server.close()
  }
})

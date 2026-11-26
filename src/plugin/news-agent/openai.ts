import type { LlmAdapter, LlmRequest, LlmResponse } from '../../core/llm/index.js'
import { EchoLlmAdapter } from '../../core/llm/index.js'
import type { ToolSchema } from '../../core/tools/index.js'

export interface OpenAiLlmOptions {
  readonly apiKey: string
  readonly model: string
  readonly baseUrl?: string
  readonly temperature?: number
  readonly fetchImpl?: typeof fetch
}

export interface ModelConfig {
  readonly apiKey?: string
  readonly model: string
  readonly baseUrl?: string
}

interface ChatMessage {
  readonly role: 'system' | 'user' | 'assistant'
  readonly content: string
}

/**
 * OpenAI-compatible chat adapter. The harness keeps tool calls in its own
 * session log, so results are replayed to the model as a user-role block.
 */
export class OpenAiLlmAdapter implements LlmAdapter {
  private readonly fetchImpl: typeof fetch

  constructor(private readonly options: OpenAiLlmOptions) {
    this.fetchImpl = options.fetchImpl ?? fetch
  }

  async complete(request: LlmRequest): Promise<LlmResponse> {
    const messages: ChatMessage[] = [
      { role: 'system', content: request.system },
      ...request.messages
        .filter((message) => message.role !== 'system')
        .map((message) => ({
          role: message.role === 'tool' ? 'user' as const : message.role,
          content: message.content,
        })),
    ]

    if (request.toolResults.length > 0) {
      messages.push({
        role: 'user',
        content: `工具执行结果：\n${request.toolResults.map((result) =>
          `- ${result.name}${result.isError ? '（失败）' : ''}: ${result.content}`).join('\n')}`,
      })
    }

    const response = await this.fetchImpl(`${this.baseUrl()}/chat/completions`, {
      method: 'POST',
      signal: request.signal,
      headers: {
        authorization: `Bearer ${this.options.apiKey}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        model: request.model ?? this.options.model,
        messages,
        ...(request.tools.length > 0
          ? { tools: request.tools.map(toFunctionTool), tool_choice: 'auto' }
          : {}),
        ...(this.options.temperature === undefined ? {} : { temperature: this.options.temperature }),
      }),
    })

    if (!response.ok) {
      const detail = (await response.text()).slice(0, 400)
      throw new Error(`LLM request failed (${response.status}): ${detail}`)
    }

    const payload = await response.json() as {
      choices?: {
        message?: {
          content?: string | null
          tool_calls?: { id?: string; function?: { name?: string; arguments?: string } }[]
        }
      }[]
    }
    const message = payload.choices?.[0]?.message
    const toolCalls = (message?.tool_calls ?? []).flatMap((call) => {
      const name = call.function?.name
      if (!name) return []
      return [{
        ...(call.id ? { id: call.id } : {}),
        name,
        arguments: parseArguments(call.function?.arguments),
      }]
    })

    return {
      ...(message?.content ? { text: message.content } : {}),
      ...(toolCalls.length > 0 ? { toolCalls } : {}),
    }
  }

  private baseUrl(): string {
    const base = this.options.baseUrl ?? 'https://api.openai.com/v1'
    return base.replace(/\/+$/, '')
  }
}

export function createNewsLlm(): LlmAdapter {
  const config = resolveModelConfig()
  if (!config.apiKey) return new EchoLlmAdapter()

  return new OpenAiLlmAdapter({
    apiKey: config.apiKey,
    model: config.model,
    ...(config.baseUrl ? { baseUrl: config.baseUrl } : {}),
  })
}

export function resolveModelConfig(): ModelConfig {
  return {
    ...(process.env.NEWS_AGENT_API_KEY ?? process.env.OPENAI_API_KEY
      ? { apiKey: process.env.NEWS_AGENT_API_KEY ?? process.env.OPENAI_API_KEY }
      : {}),
    model: process.env.NEWS_AGENT_MODEL ?? process.env.OPENAI_MODEL ?? 'gpt-4.1-mini',
    ...(process.env.NEWS_AGENT_BASE_URL ?? process.env.OPENAI_BASE_URL
      ? { baseUrl: process.env.NEWS_AGENT_BASE_URL ?? process.env.OPENAI_BASE_URL }
      : {}),
  }
}

function toFunctionTool(tool: ToolSchema) {
  const properties: Record<string, { type: string; description?: string }> = {}
  const required: string[] = []

  for (const [name, parameter] of Object.entries(tool.parameters)) {
    properties[name] = {
      type: parameter.type === 'array' ? 'array' : parameter.type,
      ...(parameter.description ? { description: parameter.description } : {}),
      ...(parameter.type === 'array' ? { items: { type: 'string' } } : {}),
    }
    if (parameter.required) required.push(name)
  }

  return {
    type: 'function',
    function: {
      name: tool.name,
      description: tool.description,
      parameters: { type: 'object', properties, ...(required.length > 0 ? { required } : {}) },
    },
  }
}

function parseArguments(raw: string | undefined): Record<string, unknown> {
  if (!raw) return {}
  try {
    const parsed: unknown = JSON.parse(raw)
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
      ? parsed as Record<string, unknown>
      : {}
  } catch {
    return {}
  }
}

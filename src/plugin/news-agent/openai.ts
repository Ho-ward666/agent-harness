import type { LlmAdapter, LlmRequest, LlmResponse } from '../../core/llm/index.js'
import type { ToolSchema } from '../../core/tools/index.js'

export interface OpenAiLlmOptions {
  readonly apiKey: string
  readonly model: string
  readonly baseUrl?: string
  readonly temperature?: number
  readonly fetchImpl?: typeof fetch
  /** Convert Markdown image links in user messages to image_url content parts. */
  readonly vision?: boolean
}

interface ChatContentPart {
  readonly type: 'text' | 'image_url'
  readonly text?: string
  readonly image_url?: { readonly url: string }
}

interface ChatMessage {
  readonly role: 'system' | 'user' | 'assistant'
  readonly content: string | readonly ChatContentPart[]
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
        .map((message) => {
          const role = message.role === 'tool' ? 'user' as const : message.role
          return {
            role,
            content: role === 'user' && this.options.vision
              ? withImages(message.content)
              : message.content,
          }
        }),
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

function withImages(text: string): string | readonly ChatContentPart[] {
  const images = [...text.matchAll(/!\[[^\]]*]\((https?:\/\/[^)\s]+)\)/g)]
    .flatMap((match) => match[1] ? [match[1]] : [])
  if (images.length === 0) return text

  return [
    { type: 'text', text },
    ...[...new Set(images)].map((url) => ({
      type: 'image_url' as const,
      image_url: { url },
    })),
  ]
}

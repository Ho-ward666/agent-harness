import type { LlmAdapter, LlmRequest, LlmResponse } from '../../core/llm/index.js'
import type { ToolSchema } from '../../core/tools/index.js'

export interface AnthropicLlmOptions {
  readonly apiKey: string
  readonly model: string
  readonly baseUrl?: string
  readonly maxTokens?: number
  readonly fetchImpl?: typeof fetch
}

interface AnthropicBlock {
  readonly type: string
  readonly text?: string
  readonly id?: string
  readonly name?: string
  readonly input?: Readonly<Record<string, unknown>>
}

interface AnthropicMessage {
  readonly role: 'user' | 'assistant'
  readonly content: string | readonly AnthropicBlock[]
}

/**
 * Anthropic Messages API adapter, also used by Claude Code compatible
 * gateways. Tool loops are replayed as real `tool_use` / `tool_result`
 * blocks, which the Messages API requires.
 */
export class AnthropicLlmAdapter implements LlmAdapter {
  private readonly fetchImpl: typeof fetch
  private readonly pending = new Map<string, readonly AnthropicBlock[]>()

  constructor(private readonly options: AnthropicLlmOptions) {
    this.fetchImpl = options.fetchImpl ?? fetch
  }

  async complete(request: LlmRequest): Promise<LlmResponse> {
    if (request.step === 1) this.pending.delete(request.agentId)

    const response = await this.fetchImpl(this.endpoint(), {
      method: 'POST',
      signal: request.signal,
      headers: {
        'content-type': 'application/json',
        'x-api-key': this.options.apiKey,
        authorization: `Bearer ${this.options.apiKey}`,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model: request.model ?? this.options.model,
        max_tokens: this.options.maxTokens ?? 4096,
        system: request.system,
        messages: this.messages(request),
        ...(request.tools.length > 0 ? { tools: request.tools.map(toAnthropicTool) } : {}),
      }),
    })

    if (!response.ok) {
      const detail = (await response.text()).slice(0, 400)
      throw new Error(`LLM request failed (${response.status}): ${detail}`)
    }

    const payload = await response.json() as { readonly content?: readonly AnthropicBlock[] }
    const blocks = payload.content ?? []
    const text = blocks
      .filter((block) => block.type === 'text')
      .map((block) => block.text ?? '')
      .join('')
      .trim()

    const toolCalls = blocks.flatMap((block) => {
      if (block.type !== 'tool_use' || !block.id || !block.name) return []
      return [{ id: block.id, name: block.name, arguments: block.input ?? {} }]
    })

    if (toolCalls.length > 0) this.pending.set(request.agentId, blocks)

    return {
      ...(text ? { text } : {}),
      ...(toolCalls.length > 0 ? { toolCalls } : {}),
    }
  }

  private messages(request: LlmRequest): AnthropicMessage[] {
    const messages: AnthropicMessage[] = request.messages
      .filter((message) => message.role !== 'system')
      .map((message) => ({
        role: message.role === 'assistant' ? 'assistant' as const : 'user' as const,
        content: message.content,
      }))

    const blocks = this.pending.get(request.agentId)
    if (request.toolResults.length > 0 && blocks) {
      messages.push({ role: 'assistant', content: blocks })
      messages.push({
        role: 'user',
        content: request.toolResults.map((result) => ({
          type: 'tool_result',
          tool_use_id: result.callId,
          content: result.content,
          ...(result.isError ? { is_error: true } : {}),
        })),
      })
      this.pending.delete(request.agentId)
      return messages
    }

    if (request.toolResults.length > 0) {
      messages.push({
        role: 'user',
        content: `工具执行结果：\n${request.toolResults.map((result) =>
          `- ${result.name}${result.isError ? '（失败）' : ''}: ${result.content}`).join('\n')}`,
      })
    }
    return messages
  }

  private endpoint(): string {
    const base = (this.options.baseUrl ?? 'https://api.anthropic.com').replace(/\/+$/, '')
    return base.endsWith('/v1') ? `${base}/messages` : `${base}/v1/messages`
  }
}

function toAnthropicTool(tool: ToolSchema) {
  const properties: Record<string, { type: string; description?: string; items?: { type: string } }> = {}
  const required: string[] = []

  for (const [name, parameter] of Object.entries(tool.parameters)) {
    properties[name] = {
      type: parameter.type,
      ...(parameter.description ? { description: parameter.description } : {}),
      ...(parameter.type === 'array' ? { items: { type: 'string' } } : {}),
    }
    if (parameter.required) required.push(name)
  }

  return {
    name: tool.name,
    description: tool.description,
    input_schema: {
      type: 'object',
      properties,
      ...(required.length > 0 ? { required } : {}),
    },
  }
}

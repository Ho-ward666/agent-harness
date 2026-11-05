import type { Message } from '../session/index.js'
import type { ToolResult, ToolSchema } from '../tools/index.js'

export interface LlmToolCall {
  readonly id?: string
  readonly name: string
  readonly arguments: Readonly<Record<string, unknown>>
}

export interface LlmRequest {
  readonly agentId: string
  readonly step: number
  readonly provider?: string
  readonly model?: string
  readonly system: string
  readonly messages: readonly Message[]
  readonly tools: readonly ToolSchema[]
  readonly toolResults: readonly ToolResult[]
  readonly signal: AbortSignal
}

export interface LlmResponse {
  readonly text?: string
  readonly toolCalls?: readonly LlmToolCall[]
}

export interface LlmAdapter {
  complete(request: LlmRequest): LlmResponse | Promise<LlmResponse>
}

export class EchoLlmAdapter implements LlmAdapter {
  complete(request: LlmRequest): LlmResponse {
    const latest = [...request.messages].reverse().find((message) => message.role === 'user')
    return { text: `echo: ${latest?.content ?? ''}` }
  }
}

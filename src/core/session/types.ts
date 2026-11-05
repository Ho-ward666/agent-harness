export type SessionId = string

export interface Message {
  readonly id: string
  readonly role: 'system' | 'user' | 'assistant' | 'tool'
  readonly content: string
  readonly createdAt: number
}

export interface SessionToolCall {
  readonly id: string
  readonly name: string
  readonly arguments: Record<string, unknown>
}

export interface SessionToolResult {
  readonly callId: string
  readonly name: string
  readonly content: string
  readonly isError: boolean
}

export type SessionEventInput =
  | { readonly type: 'turn/start'; readonly turn: number }
  | { readonly type: 'turn/end'; readonly turn: number; readonly reason?: string }
  | { readonly type: 'step/start'; readonly turn: number; readonly step: number }
  | { readonly type: 'step/end'; readonly turn: number; readonly step: number }
  | { readonly type: 'system/message'; readonly message: Message }
  | { readonly type: 'user/message'; readonly message: Message }
  | { readonly type: 'assistant/message'; readonly message: Message }
  | { readonly type: 'tool/call'; readonly call: SessionToolCall }
  | { readonly type: 'tool/result'; readonly result: SessionToolResult }

type EventEnvelope<T> = T extends unknown
  ? T & { readonly seq: number; readonly time: number }
  : never

export type SessionEvent = EventEnvelope<SessionEventInput>

export type SessionEventListener = (event: SessionEvent) => void

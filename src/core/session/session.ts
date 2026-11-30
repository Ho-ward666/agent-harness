import type {
  Message,
  SessionEvent,
  SessionEventInput,
  SessionEventListener,
  SessionId,
  SessionToolResult,
} from './types.js'

const TOOL_RESULT_HISTORY_LIMIT = 3_000

export class Session {
  readonly createdAt = Date.now()

  private readonly events: SessionEvent[] = []
  private readonly listeners = new Set<SessionEventListener>()

  constructor(readonly id: SessionId) {}

  append(input: SessionEventInput): SessionEvent {
    const event = {
      ...input,
      seq: this.events.length,
      time: Date.now(),
    } as SessionEvent

    this.events.push(event)
    for (const listener of this.listeners) listener(event)
    return event
  }

  snapshot(): readonly SessionEvent[] {
    return [...this.events]
  }

  subscribe(listener: SessionEventListener): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  deriveMessages(): Message[] {
    const messages: Message[] = []
    for (const event of this.events) {
      if (
        event.type === 'system/message'
        || event.type === 'user/message'
        || event.type === 'assistant/message'
      ) {
        messages.push(event.message)
      } else if (event.type === 'tool/result') {
        const content = event.result.content.length > TOOL_RESULT_HISTORY_LIMIT
          ? `${event.result.content.slice(0, TOOL_RESULT_HISTORY_LIMIT)}…`
          : event.result.content
        messages.push({
          id: `tool-${event.result.callId}`,
          role: 'tool',
          content: `[${event.result.name}${event.result.isError ? ' 失败' : ''}]\n${content}`,
          createdAt: event.time,
        })
      }
    }
    return messages
  }

  latestSystemMessage(): Message | undefined {
    for (let index = this.events.length - 1; index >= 0; index -= 1) {
      const event = this.events[index]
      if (event?.type === 'system/message') return event.message
    }
    return undefined
  }

  latestToolResults(): SessionToolResult[] {
    const results: SessionToolResult[] = []
    for (let index = this.events.length - 1; index >= 0; index -= 1) {
      const event = this.events[index]
      if (!event) continue
      if (event.type === 'tool/result') results.unshift(event.result)
      if (event.type === 'step/start') break
    }
    return results
  }
}

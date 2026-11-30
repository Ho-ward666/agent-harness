import type { Session } from '../core/session/index.js'

/**
 * 本轮产生的最后一条 assistant 文本。用事件序号截断上一轮，避免等待响应时
 * 把旧答案当成本轮进度或兜底结果。
 */
export function assistantTextSince(session: Session, since: number): string | undefined {
  const events = session.snapshot()
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const event = events[index]
    if (!event || event.seq < since) return undefined
    if (event.type === 'assistant/message' && event.message.content.trim()) {
      return event.message.content
    }
  }
  return undefined
}

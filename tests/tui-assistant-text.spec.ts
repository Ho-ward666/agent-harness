import assert from 'node:assert/strict'
import test from 'node:test'
import { Session } from '../src/core/session/index.js'
import { assistantTextSince } from '../src/tui/assistant-text.js'

function appendAssistant(session: Session, content: string): void {
  session.append({
    type: 'assistant/message',
    message: { id: `message-${content}`, role: 'assistant', content, createdAt: Date.now() },
  })
}

test('assistantTextSince ignores answers from earlier turns', () => {
  const session = new Session('tui-test')
  session.append({ type: 'turn/start', turn: 1 })
  session.append({
    type: 'user/message',
    message: { id: 'user-1', role: 'user', content: 'hello', createdAt: Date.now() },
  })
  appendAssistant(session, '你好，我是新闻研究员。')
  session.append({ type: 'turn/end', turn: 1 })

  const since = session.snapshot().length
  session.append({ type: 'turn/start', turn: 2 })

  assert.equal(assistantTextSince(session, since), undefined)
})

test('assistantTextSince returns only the current turn answer', () => {
  const session = new Session('tui-test')
  session.append({ type: 'turn/start', turn: 1 })
  appendAssistant(session, '旧答案')
  session.append({ type: 'turn/end', turn: 1 })

  const since = session.snapshot().length
  session.append({ type: 'turn/start', turn: 2 })
  appendAssistant(session, '')
  assert.equal(assistantTextSince(session, since), undefined)

  appendAssistant(session, '新答案')
  assert.equal(assistantTextSince(session, since), '新答案')
})

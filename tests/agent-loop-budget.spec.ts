import assert from 'node:assert/strict'
import test from 'node:test'
import { AgentLoop } from '../src/core/agent-loop/index.js'
import { AgentRegistry } from '../src/core/agent/index.js'
import type { LlmAdapter } from '../src/core/llm/index.js'
import { SessionStore } from '../src/core/session/index.js'
import { SystemPrompt } from '../src/core/system-prompt/index.js'
import { ToolRegistry, defineTool } from '../src/core/tools/index.js'

function setup() {
  const sessions = new SessionStore()
  const systemPrompt = new SystemPrompt()
  const tools = new ToolRegistry()
  const probe = defineTool({
    name: 'probe',
    description: 'Return a fixed value.',
    parameters: {},
    execute: () => 'ok',
  })
  return { sessions, systemPrompt, tools, probe }
}

function lastAssistant(session: SessionStore, id: string): string | undefined {
  return [...session.get(id)!.deriveMessages()]
    .reverse()
    .find((message) => message.role === 'assistant')
    ?.content
}

test('AgentLoop asks for a tool-free final answer after max steps', async () => {
  const { sessions, systemPrompt, tools, probe } = setup()
  let finalCalls = 0
  const llm: LlmAdapter = {
    complete(request) {
      if (request.tools.length === 0) {
        finalCalls += 1
        assert.match(request.messages.at(-1)?.content ?? '', /检索预算已用尽/)
        assert.match(request.messages.at(-1)?.content ?? '', /原始问题：research/)
        assert.equal(
          (request.messages.at(-1)?.content.match(/- probe: ok/g) ?? []).length,
          2,
        )
        return { text: '最终结论' }
      }
      return { toolCalls: [{ name: 'probe', arguments: {} }] }
    },
  }

  const loop = new AgentLoop(sessions, {
    llm,
    systemPrompt,
    tools,
    maxSteps: 2,
    finalizeOnBudget: true,
  })
  const agents = new AgentRegistry(loop)
  const handle = await agents.create({
    sessionId: 'budget-steps',
    setup(agent) {
      tools.register(probe, agent.scope)
    },
  })

  await handle.agent.followup('research')

  assert.equal(finalCalls, 1)
  assert.equal(lastAssistant(sessions, 'budget-steps'), '最终结论')
  assert.equal(turnReason(handle.agent.session.snapshot()), 'max-steps-finalized')
})

test('AgentLoop stops an oversized tool batch and still finalizes', async () => {
  const { sessions, systemPrompt, tools, probe } = setup()
  const llm: LlmAdapter = {
    complete(request) {
      if (request.tools.length === 0) return { text: '预算内结论' }
      return {
        toolCalls: [
          { name: 'probe', arguments: {} },
          { name: 'probe', arguments: {} },
        ],
      }
    },
  }

  const loop = new AgentLoop(sessions, {
    llm,
    systemPrompt,
    tools,
    maxSteps: 5,
    maxToolCalls: 3,
    finalizeOnBudget: true,
  })
  const agents = new AgentRegistry(loop)
  const handle = await agents.create({
    sessionId: 'budget-tools',
    setup(agent) {
      tools.register(probe, agent.scope)
    },
  })

  await handle.agent.followup('research')

  const events = handle.agent.session.snapshot()
  assert.equal(events.filter((event) => event.type === 'tool/call').length, 2)
  assert.equal(lastAssistant(sessions, 'budget-tools'), '预算内结论')
  assert.equal(turnReason(events), 'tool-budget-finalized')
})

test('AgentLoop finalizes after the wall-clock limit', async () => {
  const { sessions, systemPrompt, tools } = setup()
  let calls = 0
  const llm: LlmAdapter = {
    complete(request) {
      calls += 1
      if (calls === 1) {
        return new Promise((_resolve, reject) => {
          request.signal.addEventListener('abort', () => reject(new Error('aborted')))
        })
      }
      return { text: '超时结论' }
    },
  }

  const loop = new AgentLoop(sessions, {
    llm,
    systemPrompt,
    tools,
    maxSteps: 3,
    maxTurnMs: 30,
    finalizeOnBudget: true,
  })
  const agents = new AgentRegistry(loop)
  const handle = await agents.create({ sessionId: 'turn-timeout' })

  await handle.agent.followup('slow research')

  assert.equal(lastAssistant(sessions, 'turn-timeout'), '超时结论')
  assert.equal(turnReason(handle.agent.session.snapshot()), 'turn-timeout-finalized')
})

test('AgentLoop falls back to an evidence digest when finalization keeps failing', async () => {
  const { sessions, systemPrompt, tools, probe } = setup()
  const llm: LlmAdapter = {
    complete(request) {
      if (request.tools.length === 0) throw new Error('gateway down')
      return { toolCalls: [{ name: 'probe', arguments: {} }] }
    },
  }

  const loop = new AgentLoop(sessions, {
    llm,
    systemPrompt,
    tools,
    maxSteps: 1,
    finalizeOnBudget: true,
  })
  const agents = new AgentRegistry(loop)
  const handle = await agents.create({
    sessionId: 'fallback-digest',
    setup(agent) {
      tools.register(probe, agent.scope)
    },
  })

  await handle.agent.followup('research')

  assert.match(lastAssistant(sessions, 'fallback-digest') ?? '', /证据摘要/)
  assert.match(lastAssistant(sessions, 'fallback-digest') ?? '', /probe: ok/)
})

function turnReason(events: readonly { type: string; reason?: string }[]): string | undefined {
  return [...events].reverse().find((event) => event.type === 'turn/end')?.reason
}

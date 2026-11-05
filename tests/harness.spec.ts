import assert from 'node:assert/strict'
import test from 'node:test'
import { AgentLoop } from '../src/core/agent-loop/index.js'
import { AgentRegistry } from '../src/core/agent/index.js'
import { projectTurnBoundary } from '../src/core/agent/projection.js'
import type { LlmAdapter } from '../src/core/llm/index.js'
import { Scope } from '../src/core/scope/index.js'
import { SessionStore } from '../src/core/session/index.js'
import { SystemPrompt } from '../src/core/system-prompt/index.js'
import { ToolRegistry, defineTool } from '../src/core/tools/index.js'
import { TypertRegistry } from '../src/typert/registry.js'

test('AgentLoop records steps, executes scoped tools, and updates projection', async () => {
  const sessions = new SessionStore()
  const systemPrompt = new SystemPrompt()
  const tools = new ToolRegistry()

  systemPrompt.section({
    name: 'identity',
    order: 0,
    text: 'Global prompt for {{agent_id}}.',
  })

  const llm: LlmAdapter = {
    complete(request) {
      if (request.step === 1) {
        assert.deepEqual(request.tools.map((tool) => tool.name), ['sum'])
        return {
          toolCalls: [{ name: 'sum', arguments: { a: 1, b: 2 } }],
        }
      }

      assert.equal(request.toolResults[0]?.content, '3')
      return { text: 'sum is 3' }
    },
  }

  const loop = new AgentLoop(sessions, {
    llm,
    systemPrompt,
    tools,
    maxSteps: 4,
  })
  const agents = new AgentRegistry(loop)

  const handle = await agents.create({
    sessionId: 'session-1',
    setup(agent) {
      systemPrompt.section({
        name: 'identity',
        order: 0,
        text: 'Scoped prompt for {{agent_id}}.',
      }, agent.scope)

      tools.register(defineTool({
        name: 'sum',
        description: 'Add two numbers.',
        parameters: {
          a: { type: 'number', required: true },
          b: { type: 'number', required: true },
        },
        execute(args: { a: number; b: number }) {
          return args.a + args.b
        },
      }), agent.scope)
    },
  })

  await handle.agent.followup('calculate')

  assert.deepEqual(
    handle.agent.session.snapshot().map((event) => event.type),
    [
      'turn/start',
      'system/message',
      'user/message',
      'step/start',
      'tool/call',
      'tool/result',
      'step/end',
      'step/start',
      'assistant/message',
      'step/end',
      'turn/end',
    ],
  )

  assert.equal(
    handle.agent.session.latestSystemMessage()?.content,
    'Scoped prompt for session-1.',
  )
  assert.equal(
    handle.agent.session.deriveMessages().at(-1)?.content,
    'sum is 3',
  )

  const boundary = agents.turnBoundaryOf(handle.agent.session)
  assert.equal(boundary.openTurnStartSeq, null)
  assert.equal(boundary.lastTurn, 1)
  assert.equal(boundary.lastStepBoundary?.kind, 'end')

  await handle.dispose()
  assert.equal(agents.get('session-1'), undefined)
  assert.equal(sessions.get('session-1'), undefined)
})

test('Scope shadows ancestor registrations and unwinds them on dispose', async () => {
  const systemPrompt = new SystemPrompt()
  const scope = new Scope()

  systemPrompt.section({ name: 'identity', order: 0, text: 'global' })
  systemPrompt.section({ name: 'identity', order: 0, text: 'scoped' }, scope)
  systemPrompt.variable({ name: 'goal', value: 'crawl' }, scope)
  systemPrompt.section({ name: 'goal', order: 100, text: 'Goal: {{goal}}' }, scope)

  assert.equal(
    systemPrompt.render({ agentId: 'agent-1' }, scope),
    'scoped\n\nGoal: crawl',
  )
  assert.equal(systemPrompt.render({ agentId: 'agent-1' }), 'global')

  await scope.dispose()
  assert.equal(systemPrompt.render({ agentId: 'agent-1' }, scope), 'global')
})

test('projection accepts an empty log', () => {
  assert.deepEqual(projectTurnBoundary([]), {
    openTurnStartSeq: null,
    lastStepStartSeq: null,
    lastStepBoundary: null,
    lastTurn: 0,
  })
})

test('TypertRegistry resolves registered schemas and supports removal', () => {
  const registry = new TypertRegistry()
  const dispose = registry.register('demo.schema', { type: 'object' })

  assert.deepEqual(registry.resolve('demo.schema'), { type: 'object' })
  dispose()
  assert.equal(registry.get('demo.schema'), undefined)
})

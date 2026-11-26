import assert from 'node:assert/strict'
import test from 'node:test'
import { SwitchableLlmAdapter } from '../src/core/llm/index.js'
import type { LlmAdapter } from '../src/core/llm/index.js'
import { resolveModelChoices } from '../src/plugin/news-agent/index.js'

test('SwitchableLlmAdapter delegates to the latest model', async () => {
  const first: LlmAdapter = { complete: () => ({ text: 'first' }) }
  const second: LlmAdapter = { complete: () => Promise.resolve({ text: 'second' }) }
  const adapter = new SwitchableLlmAdapter(first)

  const request = {
    agentId: 'a',
    step: 1,
    system: 's',
    messages: [],
    tools: [],
    toolResults: [],
    signal: new AbortController().signal,
  }

  assert.deepEqual(await adapter.complete(request), { text: 'first' })
  adapter.set(second)
  assert.deepEqual(await adapter.complete(request), { text: 'second' })
})

test('resolveModelChoices lists the default first and de-duplicates', () => {
  const keys = [
    'NEWS_AGENT_PROVIDER', 'NEWS_AGENT_MODEL', 'NEWS_AGENT_MODELS',
    'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_BASE_URL', 'ANTHROPIC_MODEL',
  ] as const
  const saved = new Map(keys.map((key) => [key, process.env[key]]))

  try {
    for (const key of keys) delete process.env[key]
    process.env.NEWS_AGENT_PROVIDER = 'anthropic'
    process.env.NEWS_AGENT_MODEL = 'glm-5.3-flash'
    process.env.NEWS_AGENT_MODELS = 'glm-5.3, glm-5.3-flash ,deepseek-v4-pro'

    assert.deepEqual(resolveModelChoices(), ['glm-5.3-flash', 'glm-5.3', 'deepseek-v4-pro'])

    delete process.env.NEWS_AGENT_MODELS
    assert.deepEqual(resolveModelChoices(), ['glm-5.3-flash'])
  } finally {
    for (const key of keys) {
      const value = saved.get(key)
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  }
})

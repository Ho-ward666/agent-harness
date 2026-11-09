import assert from 'node:assert/strict'
import test from 'node:test'
import { Scope } from '../src/core/scope/index.js'
import { ToolRegistry } from '../src/core/tools/index.js'
import { WebSearchPlugin } from '../src/plugin/web-search/index.js'
import type { WebSearchProvider } from '../src/plugin/web-search/index.js'

test('WebSearchPlugin registers and executes a scoped web_search tool', async () => {
  const provider: WebSearchProvider = {
    async search(request) {
      assert.equal(request.query, 'agent harness')
      assert.equal(request.limit, 3)
      return [
        {
          title: 'Agent Harness',
          url: 'https://example.com/agent-harness',
          snippet: 'A minimal agent framework.',
        },
      ]
    },
  }

  const tools = new ToolRegistry()
  const scope = new Scope()
  const plugin = new WebSearchPlugin({ provider })
  plugin.install(tools, scope)

  assert.deepEqual(tools.schemas(scope).map((tool) => tool.name), ['web_search'])

  const result = await tools.execute({
    id: 'call-1',
    name: 'web_search',
    arguments: { query: 'agent harness', limit: 3 },
  }, {
    scope,
    signal: new AbortController().signal,
  })

  assert.equal(result.isError, false)
  assert.match(result.content, /https:\/\/example\.com\/agent-harness/)

  await scope.dispose()
  assert.equal(tools.get('web_search', scope), undefined)
})

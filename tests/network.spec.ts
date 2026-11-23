import assert from 'node:assert/strict'
import test from 'node:test'
import { NewsSourceCatalog, NewsSourceService } from '../src/plugin/news-source/index.js'
import { WebFetch } from '../src/plugin/webfetch/index.js'

const live = process.env.NEWS_AGENT_NETWORK === '1'
const targets = ['openai-news', 'the-verge', 'cnbc-top']

test('live priority-1 feeds stay parseable', { skip: !live && 'set NEWS_AGENT_NETWORK=1' }, async () => {
  const catalog = new NewsSourceCatalog()
  const service = new NewsSourceService(new WebFetch())

  for (const id of targets) {
    const source = catalog.get(id)
    if (!source) throw new Error(`missing source ${id}`)
    const result = await service.discover(source)
    assert.ok(result.items.length > 0, `${id} returned no items`)
    assert.ok((result.items[0]?.title.length ?? 0) > 0, `${id} item missing title`)
    assert.match(result.items[0]?.url ?? '', /^https:\/\//)
  }
})

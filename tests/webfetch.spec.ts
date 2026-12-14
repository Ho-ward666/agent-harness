import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import test from 'node:test'
import { Scope } from '../src/core/scope/index.js'
import { ToolRegistry } from '../src/core/tools/index.js'
import { WebFetch, WebFetchError, WebFetchPlugin } from '../src/plugin/webfetch/index.js'

const ARTICLE = '<html><body><article><p>Hello from the test server.</p></article></body></html>'

async function startServer(): Promise<{ server: Server; origin: string; hits: () => number }> {
  let pageHits = 0
  const server = createServer((request, response) => {
    const url = request.url ?? '/'
    if (url === '/robots.txt') {
      response.writeHead(200, { 'content-type': 'text/plain' })
      response.end('User-agent: *\nDisallow: /private/\n')
      return
    }
    if (url === '/redirect') {
      response.writeHead(302, { location: '/page' })
      response.end()
      return
    }
    if (url === '/large') {
      response.writeHead(200, { 'content-type': 'text/plain' })
      response.end('x'.repeat(2048))
      return
    }
    if (url === '/gbk') {
      response.writeHead(200, { 'content-type': 'text/html' })
      response.end(Buffer.from([0xD6, 0xD0, 0xCE, 0xC4]))
      return
    }
    if (url === '/media-index') {
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
      response.end(`<html><head><title>奶蛙图库</title></head><body>
        <h1>奶蛙图片与表情包图库</h1><p>找到 1 张表情</p>
        <article class="library-card">
          <img src="/media/naiwa/dot-naiwa-0291-poster.webp" alt="奶蛙闪身步。">
          <a href="/zh/memes/dot-naiwa-0291" aria-label="查看闪身步"></a>
        </article>
        <script>{"src":"\\/media\\/naiwa\\/dot-naiwa-0291.gif","format":"gif"}</script>
      </body></html>`)
      return
    }
    if (url === '/image.gif') {
      response.writeHead(200, { 'content-type': 'image/gif' })
      response.end(Buffer.from('GIF89a', 'ascii'))
      return
    }
    if (url === '/slow') {
      setTimeout(() => {
        response.writeHead(200, { 'content-type': 'text/html' })
        response.end(ARTICLE)
      }, 500)
      return
    }
    pageHits += 1
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
    response.end(ARTICLE)
  })

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo
  return { server, origin: `http://127.0.0.1:${port}`, hits: () => pageHits }
}

test('WebFetch follows redirects, caches, and caps body size', async () => {
  const { server, origin, hits } = await startServer()
  const webfetch = new WebFetch({
    allowPrivateHosts: true,
    allowedDomains: ['127.0.0.1'],
    respectRobots: true,
  })

  try {
    const page = await webfetch.fetch(`${origin}/redirect`)
    assert.equal(page.statusCode, 200)
    assert.equal(page.finalUrl, `${origin}/page`)
    assert.deepEqual(page.redirects, [`${origin}/page`])
    assert.match(page.body, /Hello from the test server/)

    const cached = await webfetch.fetch(`${origin}/redirect`)
    assert.equal(cached.cacheHit, true)
    assert.equal(hits(), 1)

    await assert.rejects(
      webfetch.fetch(`${origin}/large`, { maxBytes: 128 }),
      (error: unknown) => error instanceof WebFetchError && error.code === 'too-large',
    )
    await assert.rejects(
      webfetch.fetch(`${origin}/private/story`),
      (error: unknown) => error instanceof WebFetchError && error.code === 'blocked-by-robots',
    )
    await assert.rejects(
      webfetch.fetch('file:///etc/passwd'),
      (error: unknown) => error instanceof WebFetchError && error.code === 'blocked-scheme',
    )
  } finally {
    server.close()
  }
})

test('WebFetch blocks private hosts and enforces timeouts', async () => {
  const { server, origin } = await startServer()
  const strict = new WebFetch({ respectRobots: false })
  const slow = new WebFetch({ allowPrivateHosts: true, respectRobots: false, timeoutMs: 50 })

  try {
    await assert.rejects(
      strict.fetch(`${origin}/page`),
      (error: unknown) => error instanceof WebFetchError && error.code === 'blocked-host',
    )
    await assert.rejects(
      slow.fetch(`${origin}/slow`),
      (error: unknown) => error instanceof WebFetchError && error.code === 'timeout',
    )
  } finally {
    server.close()
  }
})

test('WebFetchPlugin extracts readable text from any public URL', async () => {
  const { server, origin } = await startServer()
  const tools = new ToolRegistry()
  const scope = new Scope()
  const plugin = new WebFetchPlugin({
    fetcher: new WebFetch({
      allowPrivateHosts: true,
      allowedDomains: ['127.0.0.1'],
      respectRobots: true,
    }),
  })
  plugin.install(tools, scope)

  try {
    const result = await tools.execute({
      id: 'fetch-1',
      name: 'web_fetch',
      arguments: { url: `${origin}/page` },
    }, { scope, signal: new AbortController().signal })

    assert.equal(result.isError, false)
    const page = JSON.parse(result.content) as { url: string; text: string; statusCode: number }
    assert.equal(page.statusCode, 200)
    assert.equal(page.url, `${origin}/page`)
    assert.match(page.text, /Hello from the test server/)
  } finally {
    await scope.dispose()
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
})

test('WebFetch decodes GBK pages when charset is missing', async () => {
  const { server, origin } = await startServer()
  const webfetch = new WebFetch({ allowPrivateHosts: true, respectRobots: false })

  try {
    const page = await webfetch.fetch(`${origin}/gbk`)
    assert.equal(page.body, '中文')
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
})

test('WebFetchPlugin stops retrying a site after a network failure', async () => {
  let calls = 0
  const tools = new ToolRegistry()
  const scope = new Scope()
  new WebFetchPlugin({
    fetcher: new WebFetch({
      allowPrivateHosts: true,
      respectRobots: false,
      fetcher: async () => {
        calls += 1
        throw new TypeError('fetch failed')
      },
    }),
  }).install(tools, scope)

  const context = { scope, signal: new AbortController().signal }
  try {
    const first = await tools.execute({
      id: 'fail-1',
      name: 'web_fetch',
      arguments: { url: 'https://zh.wikipedia.org/wiki/a' },
    }, context)
    assert.equal(first.isError, true)

    const second = await tools.execute({
      id: 'fail-2',
      name: 'web_fetch',
      arguments: { url: 'https://ja.wikipedia.org/wiki/b' },
    }, context)
    assert.equal(second.isError, true)
    assert.match(second.content, /不再重试/)
    assert.equal(calls, 1)
  } finally {
    await scope.dispose()
  }
})

test('WebFetchPlugin returns image, link and media indexes for JS-like galleries', async () => {
  const { server, origin } = await startServer()
  const tools = new ToolRegistry()
  const scope = new Scope()
  new WebFetchPlugin({
    fetcher: new WebFetch({ allowPrivateHosts: true, respectRobots: false }),
  }).install(tools, scope)

  try {
    const result = await tools.execute({
      id: 'media-1',
      name: 'web_fetch',
      arguments: { url: `${origin}/media-index` },
    }, { scope, signal: new AbortController().signal })

    assert.equal(result.isError, false)
    const page = JSON.parse(result.content) as {
      text: string
      media: {
        images: { url: string; alt?: string }[]
        links: { url: string; text?: string }[]
        files: string[]
      }
    }
    assert.equal(page.media.images[0]?.alt, '奶蛙闪身步。')
    assert.equal(page.media.images[0]?.url, `${origin}/media/naiwa/dot-naiwa-0291-poster.webp`)
    assert.ok(page.media.links.some((link) => link.url === `${origin}/zh/memes/dot-naiwa-0291`))
    assert.ok(page.media.files.includes(`${origin}/media/naiwa/dot-naiwa-0291.gif`))
    assert.match(page.text, /页面媒体索引/)
    assert.match(page.text, /奶蛙闪身步/)
  } finally {
    await scope.dispose()
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
})

test('WebFetchPlugin reports binary media without dumping bytes into text', async () => {
  const { server, origin } = await startServer()
  const tools = new ToolRegistry()
  const scope = new Scope()
  new WebFetchPlugin({
    fetcher: new WebFetch({ allowPrivateHosts: true, respectRobots: false }),
  }).install(tools, scope)

  try {
    const result = await tools.execute({
      id: 'gif-1',
      name: 'web_fetch',
      arguments: { url: `${origin}/image.gif` },
    }, { scope, signal: new AbortController().signal })

    const page = JSON.parse(result.content) as { binary?: boolean; text: string; contentType: string }
    assert.equal(page.binary, true)
    assert.equal(page.text, '')
    assert.equal(page.contentType, 'image/gif')
  } finally {
    await scope.dispose()
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
})

test('WebFetchPlugin compact mode rejects duplicate URLs', async () => {
  const { server, origin, hits } = await startServer()
  const tools = new ToolRegistry()
  const scope = new Scope()
  new WebFetchPlugin({
    fetcher: new WebFetch({ allowPrivateHosts: true, respectRobots: false }),
    compact: true,
    rejectDuplicates: true,
    defaultMaxChars: 1000,
  }).install(tools, scope)

  const context = { scope, signal: new AbortController().signal }
  try {
    const first = await tools.execute({
      id: 'compact-fetch-1',
      name: 'web_fetch',
      arguments: { url: `${origin}/page` },
    }, context)
    const page = JSON.parse(first.content) as { text: string; bytes?: number }
    assert.match(page.text, /Hello from the test server/)
    assert.equal(page.bytes, undefined)

    const second = await tools.execute({
      id: 'compact-fetch-2',
      name: 'web_fetch',
      arguments: { url: `${origin}/page` },
    }, context)
    assert.equal((JSON.parse(second.content) as { duplicate?: boolean }).duplicate, true)
    assert.equal(hits(), 1)
  } finally {
    await scope.dispose()
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
})

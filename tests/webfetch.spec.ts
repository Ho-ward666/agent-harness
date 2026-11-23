import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import test from 'node:test'
import { WebFetch, WebFetchError } from '../src/plugin/webfetch/index.js'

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

import { readFileSync } from 'node:fs'
import { ProxyAgent, fetch as undiciFetch } from 'undici'

/**
 * Harness Bench injects a local inspection proxy and a temporary CA. Node's
 * built-in fetch ignores those variables, so model requests use undici's
 * ProxyAgent while search and fetch keep their direct connections.
 */
export function createBenchFetch(env: NodeJS.ProcessEnv = process.env): typeof fetch {
  const proxy = env.HTTPS_PROXY ?? env.https_proxy ?? env.HTTP_PROXY ?? env.http_proxy
  if (!proxy) return fetch

  const caFile = env.NODE_EXTRA_CA_CERTS
    ?? env.SSL_CERT_FILE
    ?? env.CURL_CA_BUNDLE
    ?? env.REQUESTS_CA_BUNDLE
  const ca = caFile ? readFileSync(caFile) : undefined
  const tls = ca ? { ca } : undefined

  const dispatcher = new ProxyAgent({
    uri: proxy,
    ...(tls ? { requestTls: tls, proxyTls: tls } : {}),
  })

  return ((input: RequestInfo | URL, init?: RequestInit) =>
    undiciFetch(input as string, { ...init, dispatcher } as never)) as unknown as typeof fetch
}

import { readFileSync } from 'node:fs'
import { ProxyAgent, setGlobalDispatcher } from 'undici'

/**
 * Harness Bench injects a local inspection proxy and a temporary CA. Node's
 * built-in fetch ignores those variables, so route every fetch through undici.
 */
export function installBenchProxy(env: NodeJS.ProcessEnv = process.env): boolean {
  const proxy = env.HTTPS_PROXY ?? env.https_proxy ?? env.HTTP_PROXY ?? env.http_proxy
  if (!proxy) return false

  const caFile = env.NODE_EXTRA_CA_CERTS
    ?? env.SSL_CERT_FILE
    ?? env.CURL_CA_BUNDLE
    ?? env.REQUESTS_CA_BUNDLE
  const ca = caFile ? readFileSync(caFile) : undefined
  const tls = ca ? { ca } : undefined

  setGlobalDispatcher(new ProxyAgent({
    uri: proxy,
    ...(tls ? { requestTls: tls, proxyTls: tls } : {}),
  }))
  return true
}

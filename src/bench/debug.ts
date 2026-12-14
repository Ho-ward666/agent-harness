import { appendFileSync } from 'node:fs'
import { join } from 'node:path'

const LOG_PATH = join(process.env.HOME ?? '.', '.harness-bench-agent.log')

export function debugLog(event: string, data?: Readonly<Record<string, unknown>>): void {
  if (process.env.HARNESS_BENCH_DEBUG !== '1') return
  const suffix = data ? ` ${JSON.stringify(data)}` : ''
  appendFileSync(LOG_PATH, `${new Date().toISOString()} ${event}${suffix}\n`, 'utf8')
}

export function loggedFetch(fetchImpl: typeof fetch, label: string): typeof fetch {
  if (process.env.HARNESS_BENCH_DEBUG !== '1') return fetchImpl

  return (async (input, init) => {
    const url = requestURL(input)
    debugLog(`${label}:start`, { url })
    try {
      const response = await fetchImpl(input, init)
      debugLog(`${label}:response`, { url, status: response.status })
      return response
    } catch (error) {
      debugLog(`${label}:error`, {
        url,
        message: error instanceof Error ? error.message : String(error),
      })
      throw error
    }
  }) as typeof fetch
}

function requestURL(input: RequestInfo | URL): string {
  try {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url)
    return `${url.origin}${url.pathname}`
  } catch {
    return '<invalid-url>'
  }
}

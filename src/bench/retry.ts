import { debugLog } from './debug.js'

const RETRY_STATUS = new Set([502, 503, 504])

export function retryFetch(fetchImpl: typeof fetch, attempts = 3): typeof fetch {
  return (async (input, init) => {
    for (let attempt = 1; attempt <= attempts; attempt += 1) {
      try {
        const response = await fetchImpl(input, init)
        if (!RETRY_STATUS.has(response.status) || attempt === attempts) return response
        debugLog('fetch:retry', { attempt, status: response.status })
        await response.body?.cancel()
      } catch (error) {
        if (init?.signal?.aborted || attempt === attempts) throw error
        debugLog('fetch:retry', {
          attempt,
          message: error instanceof Error ? error.message : String(error),
        })
      }
      await new Promise((resolve) => setTimeout(resolve, attempt * 500))
    }
    throw new Error('Unreachable fetch retry state')
  }) as typeof fetch
}

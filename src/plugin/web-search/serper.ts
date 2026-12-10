import type {
  WebSearchProvider,
  WebSearchRequest,
  WebSearchResult,
} from './types.js'

const ENDPOINT = 'https://google.serper.dev/search'

interface SerperResult {
  readonly title?: string
  readonly link?: string
  readonly snippet?: string
}

interface SerperResponse {
  readonly organic?: readonly SerperResult[]
}

export interface SerperSearchProviderOptions {
  readonly apiKey?: string
}

export class SerperSearchProvider implements WebSearchProvider {
  readonly name = 'serper'

  private readonly apiKey: string | undefined

  constructor(options: SerperSearchProviderOptions = {}) {
    this.apiKey = options.apiKey ?? process.env.SERPER_API_KEY
  }

  async search(request: WebSearchRequest): Promise<WebSearchResult[]> {
    const apiKey = this.apiKey?.trim()
    if (!apiKey) {
      throw new Error('Serper search requires SERPER_API_KEY')
    }

    const response = await fetch(ENDPOINT, {
      method: 'POST',
      signal: request.signal,
      headers: {
        'content-type': 'application/json',
        'x-api-key': apiKey,
      },
      body: JSON.stringify({
        q: request.query,
        num: request.limit,
      }),
    })

    if (!response.ok) {
      throw new Error(`Serper search failed with HTTP ${response.status}`)
    }

    return parseResults(await response.json() as SerperResponse).slice(0, request.limit)
  }
}

export function parseResults(response: SerperResponse): WebSearchResult[] {
  return (response.organic ?? []).flatMap((result) => {
    if (!result.title || !result.link) return []

    return [{
      title: result.title,
      url: result.link,
      snippet: result.snippet ?? '',
    }]
  })
}

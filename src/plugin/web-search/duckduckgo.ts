import type {
  WebSearchProvider,
  WebSearchRequest,
  WebSearchResult,
} from './types.js'

const USER_AGENT = 'AgentHarness/0.1 (+https://github.com/deepseek-ai/deepseek-harness)'

export class DuckDuckGoSearchProvider implements WebSearchProvider {
  readonly name = 'duckduckgo'

  async search(request: WebSearchRequest): Promise<WebSearchResult[]> {
    const url = new URL('https://html.duckduckgo.com/html/')
    url.searchParams.set('q', request.query)

    const response = await fetch(url, {
      signal: request.signal,
      headers: {
        accept: 'text/html',
        'user-agent': USER_AGENT,
      },
    })

    if (!response.ok) {
      throw new Error(`DuckDuckGo search failed with HTTP ${response.status}`)
    }

    return parseResults(await response.text()).slice(0, request.limit)
  }
}

function parseResults(html: string): WebSearchResult[] {
  const titles = [...html.matchAll(
    /<a\b([^>]*\bclass="[^"]*result__a[^"]*"[^>]*)>([\s\S]*?)<\/a>/gi,
  )]
  const snippets = [...html.matchAll(
    /<a\b[^>]*\bclass="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/a>/gi,
  )]

  return titles.flatMap((match, index) => {
    const href = match[1]?.match(/\bhref="([^"]+)"/i)?.[1]
    if (!href) return []

    return [{
      title: cleanHtml(match[2] ?? ''),
      url: unwrapUrl(href),
      snippet: cleanHtml(snippets[index]?.[1] ?? ''),
    }]
  })
}

function unwrapUrl(raw: string): string {
  try {
    const url = new URL(raw.startsWith('//') ? `https:${raw}` : raw, 'https://duckduckgo.com')
    return url.searchParams.get('uddg') ?? url.href
  } catch {
    return raw
  }
}

const ENTITIES: Readonly<Record<string, string>> = {
  amp: '&',
  quot: '"',
  apos: "'",
  lt: '<',
  gt: '>',
  nbsp: ' ',
}

function cleanHtml(input: string): string {
  return input
    .replace(/<[^>]+>/g, ' ')
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (entity, code: string) => {
      if (code.startsWith('#x')) return String.fromCodePoint(Number.parseInt(code.slice(2), 16))
      if (code.startsWith('#')) return String.fromCodePoint(Number.parseInt(code.slice(1), 10))
      return ENTITIES[code.toLowerCase()] ?? entity
    })
    .replace(/\s+/g, ' ')
    .trim()
}

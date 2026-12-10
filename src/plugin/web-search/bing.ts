import { parseHTML } from 'linkedom'
import type {
  WebSearchProvider,
  WebSearchRequest,
  WebSearchResult,
} from './types.js'

const HEADERS = {
  accept: 'text/html,application/xhtml+xml',
  'accept-language': 'zh-CN,zh;q=0.9,en;q=0.8',
  'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36',
}

/** Bing's mainland endpoint complements Google-backed Serper where Google is unreachable. */
export class BingSearchProvider implements WebSearchProvider {
  readonly name = 'bing'

  async search(request: WebSearchRequest): Promise<WebSearchResult[]> {
    const url = new URL('https://cn.bing.com/search')
    url.searchParams.set('q', request.query)
    url.searchParams.set('count', String(request.limit))

    const response = await fetch(url, {
      signal: request.signal,
      headers: HEADERS,
    })
    if (!response.ok) {
      throw new Error(`Bing search failed with HTTP ${response.status}`)
    }
    return parseResults(await response.text()).slice(0, request.limit)
  }
}

function parseResults(html: string): WebSearchResult[] {
  const { document } = parseHTML(html)
  return [...document.querySelectorAll('li.b_algo')].flatMap((node) => {
    const link = node.querySelector('h2 a[href]')
    const href = link?.getAttribute('href')
    if (!href) return []

    return [{
      title: textOf(link),
      url: new URL(href, 'https://cn.bing.com').toString(),
      snippet: textOf(node.querySelector('.b_caption p, p')),
    }]
  })
}

function textOf(node: Element | null): string {
  return (node?.textContent ?? '').replace(/\s+/g, ' ').trim()
}

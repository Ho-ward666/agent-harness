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

/** 360 Search; its HTML endpoint is reachable from mainland networks. */
export class SoSearchProvider implements WebSearchProvider {
  readonly name = 'so'

  async search(request: WebSearchRequest): Promise<WebSearchResult[]> {
    const url = new URL('https://www.so.com/s')
    url.searchParams.set('q', request.query)

    const response = await fetch(url, {
      signal: request.signal,
      headers: HEADERS,
    })
    if (!response.ok) {
      throw new Error(`360 search failed with HTTP ${response.status}`)
    }
    const html = await response.text()
    const results = parseResults(html).slice(0, request.limit)
    if (results.length === 0 && /访问异常|验证码|antispider/i.test(html)) {
      throw new Error('360 returned an anti-bot page; configure another backend')
    }
    return results
  }
}

function parseResults(html: string): WebSearchResult[] {
  const { document } = parseHTML(html)
  return [...document.querySelectorAll('li.res-list')].flatMap((node) => {
    const link = node.querySelector('h3.res-title a[href]')
    const href = link?.getAttribute('data-mdurl') ?? link?.getAttribute('href')
    if (!href) return []

    return [{
      title: textOf(link),
      url: new URL(href, 'https://www.so.com').toString(),
      snippet: textOf(node.querySelector('.res-list-summary')),
    }]
  })
}

function textOf(node: Element | null): string {
  return (node?.textContent ?? '').replace(/\s+/g, ' ').trim()
}

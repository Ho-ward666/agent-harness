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

export class SogouSearchProvider implements WebSearchProvider {
  readonly name = 'sogou'

  async search(request: WebSearchRequest): Promise<WebSearchResult[]> {
    const url = new URL('https://www.sogou.com/web')
    url.searchParams.set('query', request.query)

    const response = await fetch(url, {
      signal: request.signal,
      headers: HEADERS,
    })
    if (!response.ok) {
      throw new Error(`Sogou search failed with HTTP ${response.status}`)
    }
    const html = await response.text()
    const results = parseResults(html).slice(0, request.limit)
    if (results.length === 0 && /anticaptcha|antispider|验证码/i.test(html)) {
      throw new Error('Sogou returned an anti-bot page; configure another backend')
    }
    return results
  }
}

function parseResults(html: string): WebSearchResult[] {
  const { document } = parseHTML(html)
  return [...document.querySelectorAll('div.vrwrap')].flatMap((node) => {
    const link = node.querySelector('h3.vr-title a[href]')
    const href = link?.getAttribute('href')
    if (!href) return []

    return [{
      title: textOf(link),
      url: new URL(href, 'https://www.sogou.com').toString(),
      snippet: textOf(node.querySelector('.base-ellipsis, .str_info, .space-txt')),
    }]
  })
}

function textOf(node: Element | null): string {
  return (node?.textContent ?? '').replace(/\s+/g, ' ').trim()
}

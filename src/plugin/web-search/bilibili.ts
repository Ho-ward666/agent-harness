import { parseHTML } from 'linkedom'
import type {
  WebSearchProvider,
  WebSearchRequest,
  WebSearchResult,
} from './types.js'

const HEADERS = {
  accept: 'text/html,application/xhtml+xml',
  'accept-language': 'zh-CN,zh;q=0.9,en;q=0.8',
  referer: 'https://www.bilibili.com/',
  'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36',
}

/** Video search is the strongest public index for Chinese memes and slang. */
export class BilibiliSearchProvider implements WebSearchProvider {
  readonly name = 'bilibili'

  async search(request: WebSearchRequest): Promise<WebSearchResult[]> {
    const url = new URL('https://search.bilibili.com/all')
    url.searchParams.set('keyword', request.query)

    const response = await fetch(url, {
      signal: request.signal,
      headers: HEADERS,
    })
    if (!response.ok) {
      throw new Error(`Bilibili search failed with HTTP ${response.status}`)
    }
    return parseResults(await response.text()).slice(0, request.limit)
  }
}

export function parseResults(html: string): WebSearchResult[] {
  const { document } = parseHTML(html)
  return [...document.querySelectorAll('div.bili-video-card')].flatMap((node) => {
    const link = node.querySelector('a[href*="/video/BV"]')
    const href = link?.getAttribute('href')
    if (!href) return []

    const titleNode = node.querySelector('h3.bili-video-card__info--tit')
    const title = (titleNode?.getAttribute('title') ?? titleNode?.textContent ?? '')
      .replace(/\s+/g, ' ')
      .trim()
    if (!title) return []

    const author = textOf(node.querySelector('.bili-video-card__info--author'))
    const date = textOf(node.querySelector('.bili-video-card__info--date'))
    const meta = [author, date].filter((value) => value.length > 0).join(' · ')

    return [{
      title,
      url: new URL(href.startsWith('//') ? `https:${href}` : href, 'https://www.bilibili.com').toString(),
      snippet: meta,
    }]
  })
}

function textOf(node: Element | null): string {
  return (node?.textContent ?? '').replace(/\s+/g, ' ').trim()
}

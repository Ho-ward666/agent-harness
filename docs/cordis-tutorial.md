# Cordis 实战：高并发持续爬取 Agent

本文用一个持续运行的网页信息采集 Agent 讲解 Cordis。目标不是复刻完整 dsh，而是用尽量少的代码展示插件、服务、依赖注入、类型化事件和可回收 effect 如何组合。

## 场景

Agent 启动后持续接收起始 URL，完成以下工作：

- 以固定并发抓取网页，避免无界 `Promise.all` 压垮网络或下游模型。
- 对 URL 去重，并从已抓取页面中发现新链接。
- 通过类型化事件把页面交给分析 Agent，再把摘要写入事件流。
- 每隔数秒拉取一批任务，同一时间只运行一轮，防止任务堆积。
- 插件卸载时停止定时器、取消在途请求，并等待当前批次结束。

整体数据流如下：

```text
FeedService -> Scheduler -> CrawlerService -> crawl/page
     ^                                             |
     |                                             v
     +------------- 新链接 <---------------- CrawlAgent
                                                   |
                                                   v
                                             agent/insight
```

## Cordis 的核心映射

| 概念 | 在本场景中的作用 |
| --- | --- |
| 插件 | 封装 URL 前沿、抓取器、分析 Agent 和调度器 |
| 服务 | 把 `crawlFeed` 与 `crawler` 暴露到共享 `Context` |
| `inject` | 确保调度器启动前，被依赖的服务已经存在 |
| 类型化事件 | 抓取器发出 `crawl/page`，分析 Agent 无需直接依赖抓取器实现 |
| effect | 定时器和在途请求随插件卸载自动回收 |

## 1. 定义共享契约

先用类型约定服务边界和事件负载。声明合并只提供类型信息，不会产生运行时接线。

```ts
// contracts.ts
import type {} from '@deepseek-ai/cordis'

export interface CrawlTarget {
  url: string
  depth: number
}

export interface CrawledPage {
  url: string
  depth: number
  status: number
  html: string
  fetchedAt: number
}

export interface Insight {
  url: string
  title: string
  summary: string
  discovered: number
  createdAt: number
}

export interface FeedServiceContract {
  readonly size: number
  add(target: CrawlTarget): boolean
  take(limit: number): CrawlTarget[]
}

export interface CrawlerServiceContract {
  run(targets: readonly CrawlTarget[], signal: AbortSignal): Promise<void>
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    crawlFeed: FeedServiceContract
    crawler: CrawlerServiceContract
  }

  interface Events {
    'crawl/page'(page: CrawledPage): Promise<void>
    'agent/insight'(insight: Insight): void
  }
}
```

`Events` 声明了每个事件的监听器签名。`crawl/page` 返回 Promise，因此抓取器可以用 `ctx.parallel()` 并发等待所有消费者完成；`agent/insight` 只做观察通知，使用同步 `emit()` 即可。

## 2. 提供 URL 前沿服务

`FeedService` 维护一个有界队列和去重集合。服务本身就是一个插件，挂载时自动注册到 `ctx.crawlFeed`，卸载时自动撤销。

```ts
// feed.ts
import { Service, type Context } from '@deepseek-ai/cordis'
import type { CrawlTarget, FeedServiceContract } from './contracts.js'

const MAX_QUEUE = 10_000

export class FeedService extends Service implements FeedServiceContract {
  private readonly queue: CrawlTarget[] = []
  private readonly seen = new Set<string>()

  constructor(ctx: Context) {
    super(ctx, 'crawlFeed')
  }

  get size() {
    return this.queue.length
  }

  add(target: CrawlTarget): boolean {
    let url: URL
    try {
      url = new URL(target.url)
    } catch {
      return false
    }

    if (url.protocol !== 'http:' && url.protocol !== 'https:') return false
    url.hash = ''

    const key = url.href
    if (this.seen.has(key) || this.queue.length >= MAX_QUEUE) return false

    this.seen.add(key)
    this.queue.push({ url: key, depth: target.depth })
    return true
  }

  take(limit: number): CrawlTarget[] {
    return this.queue.splice(0, Math.max(0, limit))
  }
}

export const name = 'crawl/feed'

export function apply(ctx: Context) {
  ctx.plugin(FeedService)
}
```

队列上限负责背压，`seen` 集合负责去重。示例把状态放在内存中；生产环境可把队列和已访问集合替换成 Redis 或 SQLite，而无需改动抓取器。

## 3. 实现固定并发抓取

抓取器启动固定数量的 worker。任何时刻最多只有 `concurrency` 个请求在途，因此提高吞吐量不会无限增加连接数。

```ts
// crawler.ts
import { Service, type Context } from '@deepseek-ai/cordis'
import type {
  CrawlTarget,
  CrawledPage,
  CrawlerServiceContract,
} from './contracts.js'

export interface CrawlerOptions {
  concurrency?: number
  timeoutMs?: number
}

export class CrawlerService extends Service implements CrawlerServiceContract {
  private readonly concurrency: number
  private readonly timeoutMs: number

  constructor(ctx: Context, options: CrawlerOptions = {}) {
    super(ctx, 'crawler')
    this.concurrency = options.concurrency ?? 32
    this.timeoutMs = options.timeoutMs ?? 8_000
  }

  async run(targets: readonly CrawlTarget[], signal: AbortSignal): Promise<void> {
    const queue = [...targets]
    const workers = Array.from(
      { length: this.concurrency },
      () => this.worker(queue, signal),
    )
    await Promise.all(workers)
  }

  private async worker(queue: CrawlTarget[], signal: AbortSignal): Promise<void> {
    while (!signal.aborted) {
      const target = queue.shift()
      if (!target) return

      try {
        const page = await this.fetchPage(target, signal)
        await this.ctx.parallel('crawl/page', page)
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        this.ctx.logger.warn('crawl failed: %s (%s)', target.url, message)
      }
    }
  }

  private async fetchPage(target: CrawlTarget, signal: AbortSignal): Promise<CrawledPage> {
    const timeout = AbortSignal.timeout(this.timeoutMs)
    const response = await fetch(target.url, {
      signal: AbortSignal.any([signal, timeout]),
      headers: { accept: 'text/html,application/xhtml+xml' },
    })

    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`)
    }

    return {
      url: response.url || target.url,
      depth: target.depth,
      status: response.status,
      html: await response.text(),
      fetchedAt: Date.now(),
    }
  }
}

export const name = 'crawl/crawler'

export function apply(ctx: Context) {
  ctx.plugin(CrawlerService, { concurrency: 32, timeoutMs: 8_000 })
}
```

每个 worker 在循环中领取下一个任务，所以慢请求不会阻塞其他 worker。超时通过 `AbortSignal` 传入 `fetch`，插件卸载时也能用同一个信号取消在途请求。

## 4. 编写事件驱动的分析 Agent

Agent 只依赖 `crawlFeed` 服务和 `crawl/page` 事件。它提取正文摘要，并把有限深度的新链接放回 URL 前沿，从而形成持续爬取闭环。

```ts
// agent.ts
import type { Context } from '@deepseek-ai/cordis'
import type { CrawledPage, Insight } from './contracts.js'

const MAX_DEPTH = 2

export const crawlAgent = {
  name: 'crawl/agent',
  inject: ['crawlFeed'],

  apply(ctx: Context) {
    ctx.on('crawl/page', async (page: CrawledPage) => {
      const links = extractLinks(page.html)
      const insight: Insight = {
        url: page.url,
        title: extractTitle(page.html),
        summary: stripHtml(page.html).slice(0, 240),
        discovered: links.length,
        createdAt: Date.now(),
      }

      ctx.emit('agent/insight', insight)
      if (page.depth >= MAX_DEPTH) return

      for (const link of links) {
        try {
          ctx.crawlFeed.add({
            url: new URL(link, page.url).href,
            depth: page.depth + 1,
          })
        } catch {
          // Ignore malformed links; one bad href must not fail the page.
        }
      }
    })
  },
}

function extractTitle(html: string): string {
  return html.match(/<title[^>]*>(.*?)<\/title>/is)?.[1]?.trim() ?? '(untitled)'
}

function stripHtml(html: string): string {
  return html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()
}

function extractLinks(html: string): string[] {
  return [...html.matchAll(/href=["']([^"']+)["']/gi)].map((match) => match[1]!)
}
```

这里的摘要是确定性占位实现，便于先验证并发与生命周期。实际接入模型时，只需把摘要函数替换为模型适配器或工具调用；URL 前沿与抓取器接口保持不变。

## 5. 驱动持续运行并支持安全停止

调度器每隔数秒领取一批 URL。`active` 变量保证同一时间只有一轮抓取；effect 负责停止定时器、中止请求并等待当前轮次退出。

```ts
// scheduler.ts
import type { Context } from '@deepseek-ai/cordis'

const BATCH_SIZE = 256
const INTERVAL_MS = 3_000

export const crawlScheduler = {
  name: 'crawl/scheduler',
  inject: ['crawlFeed', 'crawler'],

  apply(ctx: Context) {
    const controller = new AbortController()
    let active: Promise<void> | undefined

    const run = () => {
      if (active) return

      active = (async () => {
        const targets = ctx.crawlFeed.take(BATCH_SIZE)
        if (targets.length === 0) return
        await ctx.crawler.run(targets, controller.signal)
      })()
        .catch((error: unknown) => {
          ctx.logger.warn('crawl round failed: %s', String(error))
        })
        .finally(() => {
          active = undefined
        })
    }

    ctx.effect(() => {
      const timer = setInterval(run, INTERVAL_MS)
      run()

      return async () => {
        clearInterval(timer)
        controller.abort()
        await active
      }
    })
  },
}
```

这里使用 `setInterval` 而非递归 `setTimeout`，并依靠 single-flight 检查避免上一轮尚未结束时继续堆积任务。生产环境还应按域名增加令牌桶限速，并遵守目标站点的 `robots.txt` 与服务条款。

## 6. 组合并启动

下面的启动文件创建根 `Context`，按能力挂载服务与插件，然后注入第一个 URL。`inject` 使挂载顺序不再依赖文件书写顺序。

```ts
// main.ts
import { Context } from '@deepseek-ai/cordis'
import { FeedService } from './feed.js'
import { CrawlerService } from './crawler.js'
import { crawlAgent } from './agent.js'
import { crawlScheduler } from './scheduler.js'

const root = new Context()

await root.plugin(FeedService)
await root.plugin(CrawlerService, { concurrency: 32, timeoutMs: 8_000 })
await root.plugin(crawlAgent)
await root.plugin(crawlScheduler)

root.on('agent/insight', (insight) => {
  console.log('[insight]', insight.url, insight.summary.slice(0, 80))
})

root.crawlFeed.add({ url: 'https://example.com', depth: 0 })

process.once('SIGINT', async () => {
  await root.fiber.dispose()
})
```

运行前安装 Cordis 和 TypeScript 执行器：

```bash
pnpm add @deepseek-ai/cordis
pnpm add -D tsx
pnpm exec tsx main.ts
```

## 7. 为什么这套结构能扩展

- **并发有界**：并发上限由 worker 数量决定，而不是由 URL 数量决定。
- **持续运行**：Agent 把发现的新链接写回前沿，调度器周期性领取新批次。
- **背压明确**：队列有上限，同一时间只运行一轮，避免任务无限堆积。
- **可替换**：Feed、Crawler 和 Agent 通过服务契约与事件交互，可以独立替换实现。
- **可回收**：定时器、监听器和在途请求都属于 effect，卸载插件时按生命周期清理。
- **可限深**：链接发现受 `MAX_DEPTH` 约束，避免单站点无限扩散。

## 生产化清单

示例保持最小。上线前通常还需要：

1. 使用 Redis、SQLite 或消息队列持久化 URL 前沿与去重状态。
2. 为每个域名增加并发限制、令牌桶和退避重试。
3. 限制响应体大小、内容类型和重定向次数。
4. 解析并遵守 `robots.txt`，处理登录、Cookie 与站点服务条款。
5. 为抓取、解析和模型调用分别建立队列与指标，定位瓶颈。
6. 把分析结果写入 Session 或持久化存储，而不是只发进程内事件。

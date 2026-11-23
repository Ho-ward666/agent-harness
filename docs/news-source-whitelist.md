# 新闻来源白名单 v1

| 项目 | 内容 |
| --- | --- |
| 状态 | 已确定，priority=1 已配置启用 |
| 版本 | v1.0 |
| 验证日期 | 2026-11-23 |
| 关联文档 | [news-agent-requirements.md](./news-agent-requirements.md) |

## 1. 结论

需求文档中"AI、科技和金融的首批来源清单"此前为待确认项。本文给出一份经过实际探测的首批白名单：共 20 个来源，AI 8 个、科技 6 个、金融 6 个，每个来源都标注了抓取方式、保存范围和当前可用性。

白名单只回答"抓哪里"。是否启用、启用多少由采集任务决定：MVP 建议每个领域先启用 2 至 3 个 `priority=1` 的来源，其余作为补充。

## 2. 抓取策略分级

同一来源的"能访问列表"和"能保存正文"是两件事，因此按三级策略配置 `copyrightPolicy`：

| 策略 | 含义 | 适用条件 |
| --- | --- | --- |
| `full-text-internal` | 保存元数据、摘要和正文，仅用于本地检索与摘要，不再发布 | 站点 `robots.txt` 允许通用爬虫，正文可稳定提取 |
| `summary-only` | 只保存标题、摘要、链接和时间，正文按需在会话内临时读取 | 站点禁止 AI 类爬虫、存在付费墙或正文依赖 JS 渲染 |
| `metadata-only` | 只保存标题、链接、时间 | 仅用于发现线索，正文另找一手来源 |

判定原则：站点在 `robots.txt` 中对 `*` 允许、且正文可提取，才给 `full-text-internal`；站点显式封禁 `GPTBot`、`ClaudeBot`、`anthropic-ai` 等 AI 抓取器时，一律降级为 `summary-only`，不通过伪装 UA 绕过。

## 3. 白名单

### 3.1 AI（一手发布 + 行业媒体）

| ID | 名称 | 类型 | 地址 | 策略 | 备注 |
| --- | --- | --- | --- | --- | --- |
| `openai-news` | OpenAI News | RSS | https://openai.com/news/rss.xml | full-text-internal | 全量历史 1400+ 条，更新及时，是产品与研究发布的第一信源 |
| `anthropic-news` | Anthropic News | Sitemap | https://www.anthropic.com/sitemap.xml | full-text-internal | 无 RSS，从 sitemap 过滤 `/news/` 路径（约 280 条），按 `lastmod` 增量 |
| `google-deepmind` | Google DeepMind Blog | RSS | https://deepmind.google/blog/rss.xml | full-text-internal | 条目完整；当前网络访问正文页超时，需在部署环境复测 |
| `google-ai-blog` | Google AI Blog | RSS | https://blog.google/technology/ai/rss/ | full-text-internal | 覆盖 Gemini、搜索与开发者产品 |
| `nvidia-blog` | NVIDIA Blog | RSS | https://blogs.nvidia.com/feed/ | full-text-internal | 芯片、数据中心与产品发布 |
| `aws-ml-blog` | AWS Machine Learning Blog | RSS | https://aws.amazon.com/blogs/machine-learning/feed/ | full-text-internal | 云厂商 AI 产品与案例 |
| `microsoft-research` | Microsoft Research Blog | RSS | https://www.microsoft.com/en-us/research/feed/ | full-text-internal | Microsoft 官方新闻站对爬虫返回 403，研究博客可用 |
| `qbitai` | 量子位 | RSS | https://www.qbitai.com/feed | full-text-internal | 中文 AI 媒体，覆盖国内厂商动态 |

### 3.2 科技

| ID | 名称 | 类型 | 地址 | 策略 | 备注 |
| --- | --- | --- | --- | --- | --- |
| `the-verge` | The Verge | RSS | https://www.theverge.com/rss/index.xml | full-text-internal | Atom 格式；另有 AI 分栏 `/rss/ai-artificial-intelligence/index.xml` |
| `techcrunch` | TechCrunch | RSS | https://techcrunch.com/feed/ | summary-only | `robots.txt` 封禁 GPTBot、ClaudeBot、anthropic-ai 等，仅订阅列表 |
| `ars-technica` | Ars Technica | RSS | https://feeds.arstechnica.com/arstechnica/index | summary-only | 列表可用，详情页返回 405 与人工验证页，暂不抓正文 |
| `wired` | WIRED | RSS | https://www.wired.com/feed/rss | full-text-internal | 部分内容有付费墙，正文提取需校验长度阈值 |
| `ifanr` | 爱范儿 | RSS | https://www.ifanr.com/feed | full-text-internal | 中文科技与消费电子 |
| `apple-newsroom` | Apple Newsroom | Atom | https://www.apple.com/newsroom/rss-feed.rss | full-text-internal | 官方产品发布，适合作为公司一手信源 |

### 3.3 金融

| ID | 名称 | 类型 | 地址 | 策略 | 备注 |
| --- | --- | --- | --- | --- | --- |
| `cnbc-top` | CNBC Top News | RSS | https://www.cnbc.com/id/100003114/device/rss/rss.html | summary-only | `robots.txt` 封禁 AI 抓取器，列表 30 条、更新及时 |
| `wscn` | 华尔街见闻 | RSS | https://dedicated.wallstreetcn.com/rss.xml | summary-only | 中文财经快讯，列表 58 条；正文由前端渲染，无法直接提取 |
| `sec-8k` | SEC EDGAR 8-K | Atom | https://www.sec.gov/cgi-bin/browse-edgar?action=getcurrent&type=8-K&owner=include&count=40&output=atom | full-text-internal | 上市公司重大事项一手公告，公共领域；请求需带含联系方式的 User-Agent |
| `federal-reserve` | 美联储新闻稿 | RSS | https://www.federalreserve.gov/feeds/press_all.xml | full-text-internal | 货币政策与监管一手信息，公共领域 |
| `ecb` | 欧洲央行新闻 | RSS | https://www.ecb.europa.eu/rss/press.html | full-text-internal | 欧元区货币政策一手信息 |
| `boe` | 英格兰银行新闻 | RSS | https://www.bankofengland.co.uk/rss/news | full-text-internal | 含金融稳定与监管公告 |

## 4. 探测结果

2026-11-23 在本机网络环境下逐条请求，记录 HTTP 状态、条目数、最新条目时间与正文可提取性（正文页纯文本长度）。

| 来源 | 状态 | 条目 | 最新条目 | 正文 |
| --- | --- | --- | --- | --- |
| OpenAI News | 200 | 1422 | 2026-11-22 | 11.9K 字符 |
| Anthropic News | 200（sitemap） | 282 条 URL | — | 17.2K 字符 |
| Google DeepMind | 200 | 100 | 2026-11-18 | 当前网络超时 |
| Google AI Blog | 200 | 20 | 2026-11-19 | 12.6K 字符 |
| NVIDIA Blog | 200 | 18 | 2026-11-19 | 8.7K 字符 |
| AWS ML Blog | 200 | 20 | 2026-11-22 | 14.1K 字符 |
| Microsoft Research | 200 | 10 | 2026-11-17 | 未测 |
| 量子位 | 200 | 10 | 2026-11-22 | 4.1K 字符 |
| The Verge | 200 | 10 | 2026-11-22 | 7.2K 字符 |
| TechCrunch | 200 | 20 | 2026-11-23 | 6.7K 字符（策略限制不保存） |
| Ars Technica | 200 | 20 | 2026-11-22 | 405 / 人机验证 |
| WIRED | 200 | 50 | 2026-11-22 | 31.8K 字符 |
| 爱范儿 | 200 | 20 | 2026-11-23 | 4.1K 字符 |
| Apple Newsroom | 200 | 20 | 2026-11-19 | 12.6K 字符 |
| CNBC Top News | 200 | 30 | 2026-11-23 | 7.8K 字符（策略限制不保存） |
| 华尔街见闻 | 200 | 58 | 2026-11-23 | 仅 5 字符（JS 渲染） |
| SEC 8-K | 200 | 40 | 2026-11-20 | 公告原文可访问 |
| 美联储 | 200 | 20 | 2026-11-20 | 10.8K 字符 |
| 欧洲央行 | 200 | 15 | 2026-11-20 | 未测 |
| 英格兰银行 | 200 | 50 | 2026-11-19 | 未测 |

## 5. 排除清单

| 候选来源 | 原因 |
| --- | --- |
| MarketWatch | `robots.txt` 对通用爬虫 `Disallow: /`，全站禁止自动采集 |
| WSJ Markets RSS | 列表自 2025-01 起未更新，已停更 |
| Reuters | 停止提供公开 RSS；当前网络请求超时 |
| Bloomberg | 无公开 RSS；当前网络请求超时 |
| Financial Times | 当前网络请求超时；正文有付费墙 |
| Meta AI Blog | 连接被重置，不可达 |
| Hugging Face Blog | 连接超时，不可达 |
| Mistral | 连接超时，不可达 |
| Hacker News | 连接超时，不可达；且为聚合站，非一手信源 |
| 36 氪 | Feed 返回反爬页面，XML 不合法 |
| 机器之心 | `/rss` 返回站点首页而非订阅源 |
| VentureBeat AI | 返回 429 限流 |
| Yahoo Finance | 返回 403 |
| Microsoft News / Source | 返回 403 |
| 南华早报、动点科技 | 连接超时 / 429 |

上表中 Meta、Hugging Face、Mistral 属于 AI 领域重要一手信源，若部署环境网络可达，应优先补入。当前网络对多个海外站点不可达，需在最终部署环境复测后再决定是否启用代理。

## 6. 配置建议

字段对应需求文档 FR-01 的 `NewsSource`。

| ID | 领域 | 优先级 | 间隔 | 超时 | 并发 |
| --- | --- | --- | --- | --- | --- |
| `openai-news` | ai | 1 | 30 min | 20 s | 1 |
| `anthropic-news` | ai | 1 | 60 min | 20 s | 1 |
| `google-ai-blog` | ai | 1 | 30 min | 20 s | 1 |
| `google-deepmind` | ai | 2 | 60 min | 20 s | 1 |
| `nvidia-blog` | ai | 2 | 60 min | 20 s | 1 |
| `aws-ml-blog` | ai | 3 | 120 min | 20 s | 1 |
| `microsoft-research` | ai | 3 | 120 min | 20 s | 1 |
| `qbitai` | ai | 1 | 30 min | 15 s | 1 |
| `the-verge` | tech | 1 | 30 min | 20 s | 1 |
| `techcrunch` | tech | 1 | 30 min | 20 s | 1 |
| `ars-technica` | tech | 2 | 60 min | 20 s | 1 |
| `wired` | tech | 2 | 60 min | 20 s | 1 |
| `ifanr` | tech | 2 | 60 min | 15 s | 1 |
| `apple-newsroom` | tech | 2 | 120 min | 20 s | 1 |
| `cnbc-top` | finance | 1 | 15 min | 15 s | 1 |
| `wscn` | finance | 1 | 15 min | 15 s | 1 |
| `sec-8k` | finance | 2 | 30 min | 20 s | 1 |
| `federal-reserve` | finance | 2 | 60 min | 20 s | 1 |
| `ecb` | finance | 3 | 120 min | 20 s | 1 |
| `boe` | finance | 3 | 120 min | 20 s | 1 |

统一采用按域名限流（`maxConcurrency=1`），并设置全局 User-Agent，例如 `NewsAgent/0.1 (+<联系邮箱>)`。SEC 要求 User-Agent 中含联系方式，否则返回 403。

## 7. 已知限制

- 一手公司博客通常没有 `canonical` 之外的稳定外部 ID，去重需依赖 URL 与标题归一化。
- `summary-only` 来源只保留列表信息，Agent 回答时须引用链接，不能假装掌握全文。
- 付费墙站点（WIRED、MIT Technology Review）即使能抓取，也必须校验正文长度与关键段落，避免把订阅提示当成正文。
- 来源清单需要定期巡检：站点改版、`robots.txt` 调整、Feed 停更都会改变可用性，应由来源健康检查自动暴露。

## 8. 配置落地

白名单已写入 [`src/plugin/news-source/whitelist.ts`](../src/plugin/news-source/whitelist.ts)，20 个来源全部注册，`priority=1` 的 8 个来源默认启用。

| 领域 | 启用来源 |
| --- | --- |
| AI | `openai-news`、`anthropic-news`、`google-ai-blog`、`qbitai` |
| 科技 | `the-verge`、`techcrunch` |
| 金融 | `cnbc-top`、`wscn` |

实现中补充的两个来源级配置：

- `pathPrefix` 与 `excludePaths`：用于 sitemap 类来源，`anthropic-news` 只保留 `/news/` 下条目并排除 `/news/announcements` 分类页；`openai-news` 排除 `/business/learn/` 演示页。
- Sitemap 的 `lastmod` 只作为增量游标，不作为发布时间；发布时间以详情页元数据为准，缺失时标记 `publishedAtUnknown`。

2026-11-23 用真实网络执行 `pnpm news refresh`，8 个来源全部完成采集，共写入 138 篇；其中两个全文来源出现少量单篇超时，已记录到 `fetch_records` 并在下一轮增量重试。

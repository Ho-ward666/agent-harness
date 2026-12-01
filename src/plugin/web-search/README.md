# Web Search

通过 `web_search` 工具向 Agent 提供网页搜索能力。

```ts
const plugin = new WebSearchPlugin()
const dispose = plugin.install(tools, agent.scope)
```

默认并行使用 Bing、搜狗与 360 搜索，全部走 HTML 接口，无需 API key。后端由
`WEB_SEARCH_BACKENDS` 选择，默认 `bing,sogou,so`，可选 `duckduckgo`。单个后端被
反爬或超时只标记失败，其余结果继续参与融合。

`WebSearchService` 用 reciprocal rank fusion 合并多后端排名、按 URL 去重，并在结果
明显退化为字典词条时用核心短语回退检索；相同查询缓存 10 分钟。`web_search` 还支持
`site` 参数做站内定向检索。

搜索 provider 实现 `name` 与 `search()` 的 `WebSearchProvider` 接口，可替换为企业
搜索 API、Brave、Tavily 或其他服务；单后端用 `new WebSearchPlugin({ provider })`，
多后端用 `new WebSearchPlugin({ providers })`。

`install()` 返回注销函数；传入 Agent Scope 时，工具随 Scope 一起释放。

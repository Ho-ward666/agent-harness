# Web Search

通过 `web_search` 工具向 Agent 提供网页搜索能力。

```ts
const plugin = new WebSearchPlugin()
const dispose = plugin.install(tools, agent.scope)
```

默认使用 DuckDuckGo HTML 搜索，无需 API key。搜索 provider 实现
`WebSearchProvider` 接口，可替换为企业搜索 API、Brave、Tavily 或其他服务。

`install()` 返回注销函数；传入 Agent Scope 时，工具随 Scope 一起释放。

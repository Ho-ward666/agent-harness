# Agent Harness

参考 [deepseek-ai/deepseek-harness](https://github.com/deepseek-ai/deepseek-harness) 的核心分层生成的精简 TypeScript 框架。它保留 Agent、Session、Turn/Step 投影和扩展点的形状，但不依赖 Cordis，也不试图复刻完整产品。

## 目录

```text
agent-harness/
├── .local/            # 本地工具与运行时数据
├── docs/              # 架构与教程
├── src/
│   ├── attachment/
│   ├── core/
│   │   ├── agent/         # 公共接口、注册表、Turn/Step 投影
│   │   ├── agent-loop/    # Turn/Step 驱动与工具循环
│   │   ├── llm/           # 模型适配协议
│   │   ├── scope/         # 按 Agent 隔离的注册
│   │   ├── session/       # 追加式事件日志
│   │   ├── system-prompt/ # 提示词与变量组装
│   │   ├── tools/         # 工具注册与执行
│   │   ├── LICENSE
│   │   ├── README.md
│   │   └── UPSTREAM.json
│   ├── interaction/
│   ├── plugin/
│   │   └── web-search/    # 可替换 provider 的网页搜索能力
│   ├── utils/
│   ├── env.d.ts
│   └── main.ts
├── tests/
├── AGENTS.md
├── package.json
├── pnpm-workspace.yaml
├── tsconfig.base.json
└── tsconfig.json
```

## Agent 公共接口

`AgentRegistry` 提供在线 Agent 的 `create/get/list/dispose`，并暴露 `turnBoundaryOf(session)`。Agent 的构造与驱动由 `AgentLoop` 负责；Session 只追加事件，`core/agent/projection.ts` 从事件折叠出 Turn/Step 边界。

```ts
import { AgentLoop } from "./core/agent-loop/index.js"
import { AgentRegistry } from "./core/agent/index.js"
import { SessionStore } from "./core/session/index.js"
import { SystemPrompt } from "./core/system-prompt/index.js"
import { ToolRegistry } from "./core/tools/index.js"

const sessions = new SessionStore()
const loop = new AgentLoop(sessions, {
  systemPrompt: new SystemPrompt(),
  tools: new ToolRegistry(),
})
const agents = new AgentRegistry(loop)

const { agent } = await agents.create({ sessionId: "demo" })
await agent.followup("hello")
await agent.whenIdle()
```

## Web 搜索插件

`WebSearchPlugin` 向 `ToolRegistry` 注册 `web_search` 工具，可全局安装，也可绑定到单个 Agent Scope。

```ts
import { WebSearchPlugin } from "./plugin/index.js"

const webSearch = new WebSearchPlugin()
webSearch.install(tools, agent.scope)
```

默认 provider 使用 DuckDuckGo HTML 搜索，无需 API key。需要更换搜索服务时，实现 `WebSearchProvider` 并通过 `new WebSearchPlugin({ provider })` 注入。

## 内部文件依赖图

```mermaid
flowchart TD
  main[main.ts] --> core[core]
  core --> agentLoop[agent-loop]
  core --> agent[agent]
  core --> llm[llm]
  core --> scope[scope]
  core --> session[session]
  core --> prompt[system-prompt]
  core --> tools[tools]
  agentLoop --> agent
  agentLoop --> llm
  agentLoop --> scope
  agentLoop --> session
  agentLoop --> prompt
  agentLoop --> tools
  llm --> session
  llm --> tools
  prompt --> scope
  tools --> scope
```

箭头表示依赖方向。框架中的核心数据流是：

```text
followup -> turn/start -> system/message -> user/message -> step/start
         -> llm.complete -> tool/call -> tool/result
         -> assistant/message -> step/end -> turn/end
         -> projection(turnBoundary)
```

## 文档

- [权威新闻 Agent 与个性化 TUI 需求文档](docs/news-agent-requirements.md)
- [架构说明](docs/architecture.md)
- [Cordis 实战：高并发持续爬取 Agent](docs/cordis-tutorial.md)

## 运行

```bash
pnpm install
pnpm dev
pnpm typecheck
pnpm exec tsx --test tests/harness.spec.ts
pnpm exec tsx --test tests/web-search.spec.ts
```

当前默认使用 `EchoLlmAdapter`，可在构造 `AgentLoop` 时替换为其他 `LlmAdapter`。

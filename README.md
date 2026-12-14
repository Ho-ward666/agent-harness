# Agent Harness

参考 [deepseek-ai/deepseek-harness](https://github.com/deepseek-ai/deepseek-harness) 的核心分层生成的精简 TypeScript 框架。它保留 Agent、Session、Turn/Step 投影和扩展点的形状，但不依赖 Cordis，也不试图复刻完整产品。

## 目录

```text
agent-harness/
├── bin/               # 可直接执行的入口脚本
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
│   │   ├── web-search/    # 可替换 provider 的网页搜索能力
│   │   ├── webfetch/      # 受控 HTTP 抓取、robots 与缓存
│   │   ├── news-source/   # 来源白名单与 RSS/Atom/Sitemap 发现
│   │   ├── news-cleaner/  # 正文提取、规范化与质量标记
│   │   ├── news-store/    # SQLite 持久化、去重与事件聚类
│   │   └── news-agent/    # 新闻工具、简报与模型适配
│   ├── news/              # 采集流水线
│   ├── bench/             # Harness Bench Headless Agent 适配器
│   ├── tui/               # Ink 终端界面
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

`WebSearchPlugin` 向 `ToolRegistry` 注册 `web_search` 工具，可全局安装，也可绑定到单个 Agent Scope。工具会并行查询多个搜索后端，用 reciprocal rank fusion 融合排名、按 URL 去重，并在结果中返回参与后端与每个后端的成功/失败状态。

```ts
import { WebSearchPlugin } from "./plugin/index.js"

const webSearch = new WebSearchPlugin()
webSearch.install(tools, agent.scope)
```

默认后端为 `serper,bing,sogou,so,bilibili`（Serper、Bing、搜狗、360 与 B 站视频搜索）。Serper 调用 [Serper](https://serper.dev/) 的 Google 搜索 API，需要在 `.env` 配置 `SERPER_API_KEY`；其余后端走 HTML 接口，无需 API key。单个后端被反爬、超时或未配置 key 时会标记为失败，其余后端的结果继续融合。B 站搜索对中文梗、口语和短视频语境尤其有用。可通过 `WEB_SEARCH_BACKENDS` 改为上述后端的任意组合。需要接入其他服务时，实现 `WebSearchProvider` 并通过 `new WebSearchPlugin({ providers })` 注入。

`WebFetchPlugin` 注册 `web_fetch` 工具，可抓取任意公开 HTTP(S) 页面，抽取标题、正文与发布时间，并返回页面图片、链接和 GIF/WebP/MP4 直链索引；二进制媒体只返回元信息，不把字节塞进上下文。它复用 `WebFetch` 的超时、体积上限、私网地址拦截和 robots.txt 检查，但不受新闻来源白名单限制。

```ts
import { WebFetchPlugin } from "./plugin/index.js"

const webFetch = new WebFetchPlugin()
webFetch.install(tools, agent.scope)
```

`pnpm tui` 的对话 Agent 只安装 `web_search` 和 `web_fetch`。直接输入问题后，Agent 先联网检索，再按需打开原文核实；对话区用 `→ web_search`、`← web_fetch` 这样的行实时披露每次工具调用与结果。已采集新闻仍可通过 `/news`、`/brief`、`/sources` 等命令查看。

## Harness Bench 跑分

`bin/harness-agent` 把本项目包装成 Harness Bench 要求的 Headless Agent：接收
`--baseurl`、`--key` 与 `prompt`，调用平台模型完成检索，最后在 stdout 输出
`<hb_result>` JSON，并把轨迹写入本题工作目录的 `harness-trace.jsonl`。

先安装 Runner 并用网页账户的私有 User ID 登录：

```bash
harness-bench login https://bench.ainami.tech:3072
harness-bench list
```

再运行 WebSearch Bench：

```bash
harness-bench run --data-id websearch-bench@v1 -- harness-agent
```

首次运行会展示 Runner 的网络检查说明，确认后输入 `y`。Agent 的模型调用会通过
Runner 注入的 `HTTP_PROXY`、`HTTPS_PROXY` 和临时 CA 接受检查，搜索与网页抓取保持直连。
正式题会限制搜索/抓取次数、拒绝重复工具调用，并在提交前做一次按证据和输出格式的答案校验。

`harness-agent` 会从项目 `.env` 读取 `SERPER_API_KEY`。平台模型 ID 默认从
`/models` 自动探测，也可用 `HARNESS_BENCH_MODEL` 覆盖。协议细节见
[docs/bench-agent.md](docs/bench-agent.md)。

## 新闻 Agent

新闻链路按 `来源发现 -> Web Fetch -> 清洗去重 -> SQLite -> Agent -> TUI` 组织，默认启用[白名单](docs/news-source-whitelist.md)中 8 个 `priority=1` 来源。

```bash
pnpm news sources                  # 来源与 24h 健康状态
pnpm news refresh ai               # 采集单个领域；逐来源打印进度，Ctrl+C 可取消
pnpm news news --since 24h --topic chips
pnpm news brief --since 24h        # 带来源链接的简报
pnpm tui                           # Ink 交互界面
```

首次全量采集需要逐个抓取详情页，可能持续一到几分钟；`NEWS_MAX_ITEMS=5 pnpm news refresh ai` 可限制每个来源的条数，便于快速验证。

| 命令 | 说明 |
| --- | --- |
| `pnpm news sources` | 来源清单、保存策略与近 24 小时健康度 |
| `pnpm news refresh [领域/来源 id]` | 增量采集，参数可省略 |
| `pnpm news news` | 按时间、领域、主题、关键词查询已入库新闻 |
| `pnpm news brief` | 合并同一事件并生成带链接的简报 |
| `pnpm tui` | 交互式浏览、刷新与追问 |

完整参数、输出含义与常见问题见[命令行手册](docs/news-cli.md)。

命令之间不需要按顺序执行，唯一的依赖是 `refresh` 至少成功一次，`news`、`brief`、`tui` 才有数据可读；`sources` 随时可看。

`pnpm tui` 启动后是像素欢迎页：黄色大字 `WELCOME TO / NAIWA-NEWS`、奶蛙像素吉祥物和带光标的对话输入框；输入命令或问题后进入对话界面，`/home` 或 `Esc` 返回欢迎页。

配置 `NEWS_AGENT_MODELS` 后可用 `/model` 查看模型、`/model <名称>` 即时切换。

关键约束：

- 只抓白名单域名，协议限 HTTP(S)，默认阻断内网地址与越界重定向。
- 抓取前检查 `robots.txt`；对封禁 AI 爬虫或正文依赖 JS 的站点降级为摘要级保存。
- 正文视为不可信数据，Agent 提示词禁止执行其中指令。
- 数据库默认位于 `.local/news.db`，可用 `NEWS_DB_PATH` 覆盖。

接入真实模型时在 `.env` 中设置 `NEWS_AGENT_API_KEY`、`NEWS_AGENT_MODEL`，需要兼容接口时再设 `NEWS_AGENT_BASE_URL`；同时支持 OpenAI 协议与 Anthropic 兼容网关（可直接沿用 `ANTHROPIC_*` 变量）。`.env` 会在启动时自动加载；未配置时封面会提示填写 key，命令式功能仍可用。各服务商的填法见[命令行手册的模型配置一节](docs/news-cli.md#81-配置模型让-tui-能对话)。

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
  tui[tui] --> agentLoop
  tui --> newsAgent[news-agent]
  newsAgent --> newsStore[news-store]
  newsAgent --> newsCleaner[news-cleaner]
  news[runtime] --> newsSource[news-source]
  news --> newsCleaner
  news --> newsStore
  newsSource --> webfetch[webfetch]
  newsCleaner --> webfetch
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
pnpm exec tsx --test tests/news-runtime.spec.ts
```

当前默认使用 `EchoLlmAdapter`，可在构造 `AgentLoop` 时替换为其他 `LlmAdapter`。

真实网络测试默认跳过，显式启用：

```bash
NEWS_AGENT_NETWORK=1 pnpm exec tsx --test tests/network.spec.ts
```

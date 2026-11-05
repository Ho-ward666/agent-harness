# Agent Harness

参考 [deepseek-ai/deepseek-harness](https://github.com/deepseek-ai/deepseek-harness) 的核心分层生成的精简 TypeScript 框架。它保留 Agent、Session、Turn/Step 投影和扩展点的形状，但不依赖 Cordis，也不试图复刻完整产品。

## 目录

```text
agent-harness/
├── local/             # 本地运行数据占位
├── docs/              # 架构说明
├── src/
│   ├── attachment/    # 附件存储
│   ├── core/          # Agent 公共接口、注册表、循环、投影
│   ├── interaction/   # 用户提问等交互
│   ├── session/       # 追加式会话日志
│   ├── typert/        # 运行时 schema 注册
│   ├── utils/         # ID 与事件工具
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

`AgentRegistry` 提供在线 Agent 的 `create/get/list/dispose`，并暴露 `turnBoundaryOf(session)`。Agent 的构造与驱动由 `AgentLoop` 负责；Session 只追加事件，`core/projection.ts` 从事件折叠出 Turn/Step 边界。

```ts
const sessions = new SessionStore()
const loop = new AgentLoop(sessions)
const agents = new AgentRegistry(loop)

const { agent } = await agents.create({ sessionId: "demo" })
await agent.followup("hello")
await agent.whenIdle()
```

## 内部文件依赖图

```mermaid
flowchart TD
  main[main.ts] --> core[core]
  core --> session[session]
  core --> utils[utils]
  core --> interaction[interaction]
  core --> attachment[attachment]
  core --> typert[typert]
  session --> utils
  interaction --> session
  attachment --> utils
  typert --> utils
```

箭头表示依赖方向。框架中的核心数据流是：

```text
followup -> user/message -> turn/start -> step/start
         -> assistant/message -> step/end -> turn/end
         -> projection(turnBoundary)
```

## 文档

- [架构说明](docs/architecture.md)
- [Cordis 实战：高并发持续爬取 Agent](docs/cordis-tutorial.md)

## 运行

```bash
pnpm install
pnpm dev
pnpm typecheck
pnpm test
```

当前实现使用固定 echo responder，方便先验证框架接线；后续可在 `AgentLoop` 中替换为模型适配器。

# 架构

## 分层

| 模块 | 职责 | dsh 对应概念 |
| --- | --- | --- |
| `core/runtime-types.ts` | Agent 公共接口与生命周期事件 | `core/agent` |
| `core/agent-registry.ts` | 在线 Agent 注册、查找与释放 | `AgentRegistry` |
| `core/agent-loop.ts` | 消费输入并驱动 Turn/Step | `core/agent-loop` |
| `core/projection.ts` | 从 Session 事件纯函数折叠边界 | `projection.ts` |
| `session/session.ts` | 追加式会话事件日志 | `core/session` |
| `interaction/user-questions.ts` | 向用户提问并等待回答 | `interaction/user-questions` |
| `attachment/store.ts` | 附件准入与内存存储 | `attachment/attachment` |
| `typert/registry.ts` | 运行时 schema 注册表 | `typert/registry` |

## 生命周期

1. `AgentRegistry.create()` 委托 `AgentFactory` 创建 Agent。
2. `Agent.followup()` 把用户消息写入 Session。
3. `AgentLoop` 按顺序打开 Turn 和 Step。
4. 每一步的输入、输出与边界都以事件形式留在 Session 中。
5. `projectTurnBoundary()` 从日志派生当前 Turn/Step 状态。
6. `AgentHandle.dispose()` 把 Agent 从在线注册表移除。

## 扩展点

- 模型接入：替换 `AgentLoop` 内部的 responder。
- 持久化：为 `SessionStore` 增加 JSONL 或数据库实现。
- 工具调用：在 `step/start` 与 `step/end` 之间增加 tool 事件。
- 附件策略：在 `AttachmentStore.save()` 前增加类型、大小和内容校验。
- RPC/schema：向 `TypertRegistry` 注册序列化 schema。

## 延伸阅读

- [Cordis 实战：高并发持续爬取 Agent](cordis-tutorial.md)：以 URL 前沿、固定并发抓取、类型化事件和 effect 生命周期为例，说明如何用 Cordis 组合持续运行的采集 Agent。

# 架构

## 分层

| 模块 | 职责 | dsh 对应概念 |
| --- | --- | --- |
| `core/agent/` | Agent 公共接口、注册表与 Turn/Step 投影 | `core/agent` |
| `core/agent-loop/` | 输入队列、Turn/Step 状态机与工具循环 | `core/agent-loop` |
| `core/llm/` | 模型适配器及请求/响应协议 | `llm/llm` |
| `core/scope/` | 按 Agent 隔离的注册与生命周期 | `core/scope` |
| `core/session/` | 追加式会话事件与消息派生 | `core/session` |
| `core/system-prompt/` | 有序提示词段与变量组装 | `core/system-prompt` |
| `core/tools/` | 工具注册、schema 与批量执行 | `core/tools` |
| `interaction/user-questions.ts` | 向用户提问并等待回答 | `interaction/user-questions` |
| `attachment/store.ts` | 附件准入与内存存储 | `attachment/attachment` |
| `plugin/web-search/` | 可替换 provider 的网页搜索工具 | 搜索工具插件 |

## 生命周期

1. `AgentRegistry.create()` 委托 `AgentFactory` 创建 Agent。
2. `AgentLoop` 从 `SystemPrompt` 组装提示词，并读取 `ToolRegistry` 的可见 schema。
3. `LlmAdapter` 返回文本或工具调用；工具由 `ToolRegistry.executeBatch()` 执行。
4. 每一步的输入、输出、工具调用与边界都以事件形式留在 Session 中。
5. `projectTurnBoundary()` 从日志派生当前 Turn/Step 状态。
6. `AgentHandle.dispose()` 停止工作、释放 Agent Scope、移除 Session 与在线注册。

## 扩展点

- 模型接入：实现 `core/llm` 的 `LlmAdapter`。
- 持久化：为 `SessionStore` 增加 JSONL 或数据库实现。
- 工具扩展：向 `ToolRegistry` 注册工具，或通过 Agent Scope 注册私有工具。
- Web 搜索：实现 `WebSearchProvider`，或安装 `WebSearchPlugin` 注册 `web_search`。
- 提示词扩展：向 `SystemPrompt` 注册全局或作用域提示词段与变量。
- 附件策略：在 `AttachmentStore.save()` 前增加类型、大小和内容校验。

## 延伸阅读

- [权威新闻 Agent 与个性化 TUI 需求文档](news-agent-requirements.md)：定义新闻采集、清洗、存储、Agent 工具和 TUI 的实施范围与阶段计划。
- [Cordis 实战：高并发持续爬取 Agent](cordis-tutorial.md)：以 URL 前沿、固定并发抓取、类型化事件和 effect 生命周期为例，说明如何用 Cordis 组合持续运行的采集 Agent。

# Agent Loop

驱动 Agent 的 Turn/Step 生命周期。

- 接收 `followup`、`steer` 与 `inject` 输入。
- 每个 Turn 写入系统提示词、用户消息和步骤边界。
- 调用 `llm` 适配器，并把工具调用交给 `tools` 执行。
- 工具结果写入 Session 后进入下一步，直到不再请求工具或达到步数上限。

公共入口是 `AgentLoop`。

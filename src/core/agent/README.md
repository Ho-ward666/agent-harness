# Agent

提供 Agent 公共接口、在线注册表和 Turn/Step 投影。

- `index.ts`：`Agent`、`AgentHandle`、`AgentFactory`、`AgentRegistry`。
- `projection.ts`：从 Session 事件纯函数折叠当前 Turn/Step 边界。

`AgentRegistry` 只管理实时 Agent；具体构造与驱动由 `agent-loop` 提供。

# Core

Core 是 Agent Harness 的能力内核，按 dsh 的 core 子系统拆分为可独立替换的模块。

## 模块

| 模块 | 职责 |
| --- | --- |
| `agent/` | Agent 公共接口、在线注册表、Turn/Step 投影 |
| `agent-loop/` | 输入队列、Turn/Step 状态机、工具调用循环 |
| `llm/` | 模型适配器与请求/响应协议 |
| `scope/` | 按 Agent 隔离的注册与生命周期 |
| `session/` | 追加式事件日志与模型消息派生 |
| `system-prompt/` | 有序提示词段与变量组装 |
| `tools/` | 工具定义、schema、作用域遮蔽和批量执行 |

## 依赖方向

```text
agent-loop -> agent, llm, scope, session, system-prompt, tools
agent -> scope, session, agent/projection
llm -> session, tools
system-prompt -> scope
tools -> scope
session -> utils
```

`../session/` 保留为兼容入口，实际实现位于 `core/session/`。

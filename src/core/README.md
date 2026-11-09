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

## 模块依赖图

箭头从依赖方指向被依赖方。实线表示源码中的值导入，虚线表示源码中的类型导入；运行时服务实例通过构造参数注入，因此类型依赖的模块也可能在执行期被调用。

```mermaid
flowchart TD
  subgraph core["src/core"]
    agentLoop["agent-loop"]
    agent["agent"]
    projection["agent/projection"]
    llm["llm"]
    scope["scope"]
    session["session"]
    systemPrompt["system-prompt"]
    tools["tools"]
  end

  utils["../utils"]

  agentLoop -->|"创建并管理 Scope"| scope
  agentLoop -->|"调用 complete"| llm
  agentLoop -->|"EventBus 与 ID"| utils
  agentLoop -.->|"实现 AgentFactory 接口"| agent
  agentLoop -.->|"写入 Session 事件"| session
  agentLoop -.->|"组装系统提示词"| systemPrompt
  agentLoop -.->|"执行工具调用"| tools

  agent -->|"折叠 Turn/Step 边界"| projection
  agent -->|"发布 Agent 事件"| utils
  agent -.->|"读取 Agent Scope"| scope
  agent -.->|"持有 Session"| session

  projection -.->|"读取 SessionEvent"| session
  llm -.->|"读取 Message"| session
  llm -.->|"使用 ToolSchema 与 ToolResult"| tools
  systemPrompt -->|"使用 ScopedRegistry"| scope
  tools -->|"使用 ScopedRegistry"| scope
  session -->|"生成 Session ID"| utils
```

`../session/` 保留为兼容入口，实际实现位于 `core/session/`。

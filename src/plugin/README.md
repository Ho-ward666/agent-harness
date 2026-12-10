# Plugin

可选能力模块。插件不进入 core，通过公开接口向 Agent 注册工具或服务。

```text
plugin/
└── web-search/
    ├── plugin.ts       # 安装生命周期与 web_search 工具
    ├── service.ts      # 查询校验与结果数量限制
    ├── serper.ts       # Serper（Google 搜索 API）provider
    └── types.ts        # provider 与结果协议
```

当前提供 `WebSearchPlugin`。插件可安装到全局 `ToolRegistry`，也可绑定到单个 Agent Scope。

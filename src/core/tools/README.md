# Tools

面向模型的工具注册与执行边界。

- `defineTool()` 定义类型化工具。
- `ToolRegistry.register()` 注册全局或 Scope 工具。
- `schemas()` 输出模型可见的名称、描述和参数 schema。
- `executeBatch()` 使用有界并发执行调用，并保持结果顺序。

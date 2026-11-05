# System Prompt

组装有序系统提示词。

- `section()` 注册具名提示词段，按 `order` 和名称排序。
- `variable()` 注册变量，用 `{{name}}` 插值。
- Scope 内同名段和变量遮蔽全局贡献。
- 未知变量会让组装失败，避免发送不完整的提示词。

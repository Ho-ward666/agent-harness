# Scope

按 Agent 隔离注册和生命周期。

- `Scope` 拥有通过它注册的资源，并在 `dispose()` 时逆序释放。
- 子 Scope 继承父 Scope 的贡献。
- `ScopedRegistry` 合并全局与 Scope 链，同名项由最近的 Scope 遮蔽。

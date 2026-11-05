# Session

保存追加式事件日志，并派生模型可见消息。

- `Session.append()` 写入 Turn、Step、消息和工具事件。
- `deriveMessages()` 只投影 system、user、assistant 消息。
- `SessionStore` 管理实时 Session。

顶层 `src/session/` 是兼容导出入口，实现位于本目录。

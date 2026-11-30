# Session

保存追加式事件日志，并派生模型可见消息。

- `Session.append()` 写入 Turn、Step、消息和工具事件。
- `deriveMessages()` 按事件顺序投影 system、user、assistant 消息，并把 `tool/result` 投影为 `tool` 消息；因此后续步骤与收尾调用都能看到整轮的工具证据。
- `SessionStore` 管理实时 Session。

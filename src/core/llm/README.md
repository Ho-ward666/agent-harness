# LLM

定义模型适配边界。

- `LlmRequest`：系统提示词、消息、工具 schema、工具结果和取消信号。
- `LlmResponse`：文本或工具调用请求。
- `LlmAdapter`：模型提供方实现的最小接口。
- `EchoLlmAdapter`：用于本地运行和测试的默认适配器。

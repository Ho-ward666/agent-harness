# Harness Bench Agent

`bin/harness-agent` 是 Harness Bench Runner 的 Headless Agent 适配器。它使用本项目
已有的 `AgentLoop`、`web_search` 与 `web_fetch`，每次启动只处理一道题。

## 命令协议

Runner 固定传入六个参数：

```text
harness-agent --baseurl <模型地址> --key <临时凭据> prompt <完整提示词>
```

适配器向 `<模型地址>/chat/completions` 发送 OpenAI 兼容请求，凭据只放在
`Authorization: Bearer` 头中，不写入输出或轨迹。

Runner 启动时会注入临时代理与 CA。适配器检测到 `HTTPS_PROXY` / `HTTP_PROXY`
后，通过 undici `ProxyAgent` 把模型请求送到检查代理，并读取
`NODE_EXTRA_CA_CERTS` 或 `SSL_CERT_FILE` 信任临时证书。网页搜索与抓取保持直连。

## 输出

最终答案写到 stdout 的 `<hb_result>` 标记内：

```json
{
  "answer": "最终答案",
  "outputs": [],
  "trace": "/绝对路径/harness-trace.jsonl"
}
```

轨迹文件按 Harness Bench 要求逐行写入 `seq`、`turn`、`time`、`role` 与消息内容；
工具调用附带 `name`、`arguments`、`result` 和 `end_time`。

## 配置

| 变量 | 默认值 | 作用 |
| --- | --- | --- |
| `SERPER_API_KEY` | 无 | `web_search` 的 Serper 密钥，从项目 `.env` 读取 |
| `HARNESS_BENCH_MODEL` | 自动探测 | 覆盖平台模型 ID |
| `HARNESS_BENCH_MAX_STEPS` | `16` | 每题模型步数上限；预检为 `8` |
| `HARNESS_BENCH_MAX_TOOL_CALLS` | `12` | 每题工具调用上限；预检为 `8` |
| `HARNESS_BENCH_TURN_MS` | `130000` | 每题墙钟上限；预检为 `50000` |

首次运行会展示网络检查说明并要求输入 `y`。确认接受检查后，自动化运行可设置
`HARNESS_BENCH_ALLOW_INSPECTION=1`；该变量不会传给 Agent。

`web_search` 默认只返回 5 条结果，重复查询直接拒绝；`web_fetch` 默认最多返回
4000 字符并拒绝重复 URL，减少上下文膨胀和无效搜索。

正式题在 Agent 完成后会再执行一次无工具答案校验：按题目格式和已有证据修正草稿，
证据不足时保留原答案；预检跳过这步以控制 60 秒时限。

命中“截止日期 + 动态指标”“财务/金额”“学历”“最早提出者/出处”等题型时，会在
系统提示词中追加针对性约束：

- 截止日期统计：查询包含精确日期；从个人主页 URL 提取 handle 后补搜；累计量优先
  采用较旧/较低快照。
- 财务/金额：优先官方新闻稿或摘要表，核对指标行名、期间、币种与千/百万单位。
- 学历：本科在读按本科/学士回答，不推断成高中或只写年级。
- 最早提出者：区分整句观点与相邻子概念，避免把子理论作者拼成整句作者。

最终校验器会同时查看较早和较晚的搜索结果以及原文抓取，避免只依据最后几条证据。

## 自测

在空目录启动一个 OpenAI 兼容测试服务，然后执行：

```bash
harness-agent --baseurl http://127.0.0.1:8000/v1 --key test-key prompt "你好"
```

确认 stdout 只有一组 `<hb_result>` 标记，JSON 内的 `trace` 文件可读，且轨迹中没有
测试凭据。

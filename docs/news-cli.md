# 新闻命令行手册

| 项目 | 内容 |
| --- | --- |
| 状态 | 与当前实现一致 |
| 版本 | v1.0 |
| 更新日期 | 2026-11-26 |
| 入口 | `src/news-cli.ts`、`src/tui/main.tsx` |

## 1. 命令总览

| 命令 | 作用 | 访问网络 | 写入数据库 |
| --- | --- | --- | --- |
| `pnpm news sources` | 查看来源清单与近 24 小时健康状态 | 否 | 仅同步白名单到 `sources` 表 |
| `pnpm news refresh [目标...]` | 增量采集：发现、抓取、清洗、去重、落库 | 是 | 是 |
| `pnpm news news [选项]` | 查询已入库新闻 | 否 | 否 |
| `pnpm news brief [选项]` | 生成带来源链接的简报 | 否 | 否 |
| `pnpm tui` | 打开 Ink 交互界面 | 视操作而定 | 视操作而定 |

除 `refresh` 外，其余命令只读已采集的数据；没有刷新过就没有结果。

### 1.1 需要按顺序执行吗

不需要。命令之间只有一条硬依赖：

```text
refresh ──写入──> SQLite ──读取──> news / brief / tui
```

- `refresh` 至少成功执行一次，`news`、`brief`、`tui` 才有数据可读；
- `sources` 随时可看，不依赖也不产生新闻数据；
- `news`、`brief`、`tui` 之间没有先后关系，可以按需单独使用；
- `tui` 内部的 `/refresh`、`/news`、`/brief` 与命令行等价，可以完全替代上面几条命令。

日常只需要两步：先 `pnpm news refresh` 拉新，再用 `pnpm news brief` 或 `pnpm tui` 阅读。

## 2. 数据从哪里来

```text
白名单来源 -> RSS/Atom/Sitemap/JSON 发现 -> 游标过滤
          -> 受控 Web Fetch -> 正文提取与清洗 -> 去重
          -> SQLite(.local/news.db) -> news / brief / tui 读取
```

- 默认启用白名单中 8 个 `priority=1` 来源，其余 12 个已注册但关闭。
- 游标记录该来源已见条目中的最新发布时间（Sitemap 来源用 `lastmod`），每次只处理游标之后的新条目，并回看 6 小时重叠区，避免漏掉晚发布的条目；首次运行没有游标，取订阅源中最新的 20 条。
- 去重先看 canonical URL，再看内容指纹；重复抓取不会产生重复记录。
- 全文策略的来源保存正文；`summary-only` 来源只保存标题、摘要、链接和时间。

## 3. `pnpm news sources`

查看所有来源的配置与近 24 小时运行情况，不发起网络请求。

```bash
pnpm news sources
```

输出列：

| 列 | 含义 |
| --- | --- |
| `ID` | 来源标识，`refresh` 可直接使用 |
| `FIELD` | 领域：`ai`、`tech`、`finance` |
| `PRI` | 优先级，1 为默认启用 |
| `POLICY` | 保存策略：`full-text-internal`、`summary-only`、`metadata-only` |
| `24h ARTICLES` | 近 24 小时新入库文章数 |
| `FAILURES` | 近 24 小时失败的请求数 |
| `(off)` | 该来源当前未启用 |

```text
ID               FIELD    PRI  POLICY             24h ARTICLES  FAILURES
anthropic-news   ai       1    full-text-internal 20           0
cnbc-top         finance  1    summary-only       20           0
apple-newsroom   tech     2    full-text-internal 0            0 (off)
```

适合排查“某个来源最近是不是挂了”“哪些来源还没启用”。

## 4. `pnpm news refresh`

执行一轮增量采集，是唯一会主动访问站点的命令。

```bash
pnpm news refresh                # 全部启用来源
pnpm news refresh ai             # 单个领域
pnpm news refresh ai finance     # 多个领域
pnpm news refresh openai-news    # 单个来源 id
```

目标可以是领域名或来源 id，可传多个；留空表示全部启用来源。

执行顺序：

1. 获取订阅源并解析条目；
2. 按游标筛出新增条目；
3. 逐条校验 canonical URL 与域名白名单；
4. 按来源策略抓取详情页（摘要级来源跳过）；
5. 提取正文、规范化、计算内容指纹；
6. 幂等写入 SQLite，记录抓取记录与原始文档。

输出符号：

| 符号 | 状态 | 含义 |
| --- | --- | --- |
| `✓` | `ok` | 来源完成，没有单篇失败 |
| `!` | `partial` | 来源完成，但有部分文章抓取失败 |
| `✗` | `failed` | 订阅源本身失败，或全部文章失败 |

```text
开始采集：the-verge, cnbc-top（每来源最多 20 篇，可用 NEWS_MAX_ITEMS 调整）
→ The Verge 采集中…
→ CNBC Top News 采集中…
✓ CNBC Top News  +20 新 / 0 重复 / 0 失败  0.6s
! The Verge  +9 新 / 0 重复 / 1 失败  13.4s
完成：2 个来源，新增 29 篇，失败 0 个，耗时 14.1s
```

计数含义：

- `新`：本次新入库的文章数；
- `重复`：命中已有 URL 或内容指纹，未重复写入；
- `失败`：单篇详情页失败，已记入 `fetch_records`，下轮会重试。

末行“失败 N 个”统计的是整源失败（`✗`）的来源数量，不累计单篇失败。

运行特性：

- 来源之间最多 3 个并发，同一域名内保持串行；
- 单请求 20 秒超时，整轮采集 10 分钟上限；
- `Ctrl+C` 取消未完成请求，再按一次强制退出；
- 重复执行是幂等的，不会产生重复新闻。

首次全量采集要逐个抓详情页，可能持续一到几分钟。只想快速验证时：

```bash
NEWS_MAX_ITEMS=5 pnpm news refresh
```

## 5. `pnpm news news`

查询已入库新闻，按发布时间倒序返回。

```bash
pnpm news news
pnpm news news --since 48h
pnpm news news --field ai --limit 10
pnpm news news --topic chips --since 7d
pnpm news news --keyword 英伟达
```

| 选项 | 默认值 | 说明 |
| --- | --- | --- |
| `--since` | `24h` | 时间窗口，支持 `12h`、`3d` |
| `--field` | 全部 | `ai`、`tech`、`finance` |
| `--topic` | 全部 | 主题键，见下表 |
| `--keyword` | 无 | 在标题、摘要、正文中模糊匹配 |
| `--limit` | `20` | 最多返回条数 |

主题键由关键词映射得到：

| 键 | 覆盖内容 |
| --- | --- |
| `models` | 模型、LLM、GPT、Gemini、Claude |
| `chips` | 芯片、GPU、NVIDIA、算力 |
| `funding` | 融资、估值、轮次 |
| `earnings` | 财报、营收、季度 |
| `regulation` | 监管、反垄断、法案 |
| `security` | 安全、漏洞、攻击 |
| `cloud` | 云、AWS、Azure |
| `robotics` | 机器人 |
| `rates` | 利率、通胀、央行 |
| `markets` | 股市、美股 |
| `deal` | 收购、并购 |

输出示例：

```text
- [finance] AI交易抛售压力缓解,美股盘前科技股集体反弹
  wscn · 11/23 17:23 · https://wallstreetcn.com/articles/3786472
```

时间优先使用发布时间，缺失时回落到抓取时间。

## 6. `pnpm news brief`

在查询结果上再按事件聚合，生成可直接引用的简报。

```bash
pnpm news brief
pnpm news brief --since 48h --field ai
pnpm news brief --topic rates --limit 10
```

选项与 `news` 相同，只是没有 `--keyword`，`--limit` 默认 40。

与 `news` 的区别：

- 标题相近或内容指纹相同的报道合并为一个事件，并标注关联报道数量；
- 每条都带来源、时间和完整链接；
- 末尾对金融内容自动附加“不构成投资建议”；
- 输出为确定性文本，不依赖模型，也不需要 API key。

```text
## 新闻简报（11/22 09:56 至 11/26 09:56）

共 4 篇报道、4 个事件，来自 1 个来源。

### 金融（4 篇 / 4 个事件）

[1] AI交易抛售压力缓解，美股盘前科技股集体反弹
    来源：wscn · 11/23 17:23
    链接：https://wallstreetcn.com/articles/3786472
    摘要：随着抛售压力缓解、市场风险偏好回升……

> 金融信息仅供研究参考，不构成投资建议。
```

## 7. `pnpm tui`

打开终端交互界面，列表、详情、来源状态和采集进度都在同一屏。

```bash
pnpm tui
```

启动后是欢迎页：左侧是黄色像素字 `WELCOME TO / NAIWA-NEWS`，右侧是按原图采样渲染的奶蛙像素吉祥物，下方列出来源数、文章数和模型状态，底部是带闪烁光标的对话输入框，默认提示“遇到问题，NaiWai一下”。输入命令或问题后进入对话界面，`/home` 或 `Esc` 返回欢迎页。

直接输入问题会进入联网研究流程：Agent 先用 `web_search` 并行查询多个搜索后端并融合去重，再用 `web_fetch` 打开关键原文核实，最后给出带链接的回答。`web_fetch` 不限于新闻白名单，可抓取任意公开页面，但仍受私网地址拦截、体积上限与 robots.txt 约束。检索和抓取过程会以 `→ web_search`、`← web_fetch` 等行实时写入对话区，失败时以 `✗` 标出。

每轮对话默认最多 50 次工具调用、24 个模型步骤、180 秒墙钟时间（可用 `AGENT_MAX_TOOL_CALLS`、`AGENT_MAX_STEPS`、`AGENT_MAX_TURN_MS` 调整）。运行中标题栏会显示已耗时和工具调用次数。预算或时间用尽时会自动追加“不带工具”的收尾调用，基于压缩后的证据摘要给出结论或明确说明缺口；收尾调用失败会重试一次，仍失败则直接输出已取得的证据摘要，不会停在半截或空白。相同查询会命中 10 分钟缓存，避免重复请求。中文口语、梗和专名可用 `site` 参数做站内定向检索；搜索结果明显退化为字典词条时，服务会自动用核心短语回退检索。

| 按键 | 行为 |
| --- | --- |
| `↑` / `↓` | 选择新闻 |
| `←` / `→` | 在输入框中左右移动光标，可在文字中间插入或删除 |
| `Ctrl+G` | 开启一次性鼠标定位；随后左键点击输入框即可移动光标，点击后自动关闭 |
| `Enter` | 提交输入；输入为空且处于列表时打开当前新闻 |
| `Esc` | 关闭详情，回到欢迎页 |
| `Ctrl+C` | 有任务时取消任务，空闲时退出 |

默认不开启终端鼠标跟踪，滚轮可正常上下滚动历史输出。需要鼠标点击定位时先按 `Ctrl+G`；点击一次后会自动恢复滚轮滚动。

| TUI 命令 | 行为 |
| --- | --- |
| `/home` | 返回欢迎页（`/cover` 同义） |
| `/cover` | 重新显示封面 |
| `/model [名称]` | 查看可选模型，或切换到指定模型 |
| `/sources` | 来源健康状态 |
| `/refresh [ai\|tech\|finance\|<id>]` | 增量采集 |
| `/news [--since 24h] [--topic chips]` | 重新加载新闻列表 |
| `/brief [ai\|tech\|finance]` | 生成简报 |
| `/open <序号>` | 查看详情 |
| `/cancel` | 取消当前任务 |
| `/help` | 命令帮助 |
| `/quit` | 退出 |

直接输入自然语言会交给 Agent 分析；这一步需要配置模型密钥，否则只返回回显内容。

## 8. 环境变量

| 变量 | 默认值 | 作用 |
| --- | --- | --- |
| `NEWS_DB_PATH` | `.local/news.db` | SQLite 数据库路径 |
| `NEWS_MAX_ITEMS` | `20` | 每个来源单轮最多处理的文章数 |
| `NEWS_AGENT_PROVIDER` | 自动判断 | `openai` 或 `anthropic` |
| `NEWS_AGENT_API_KEY` / `OPENAI_API_KEY` / `ANTHROPIC_AUTH_TOKEN` | 无 | 模型密钥；未设置时使用回显适配器 |
| `NEWS_AGENT_MODEL` / `OPENAI_MODEL` / `ANTHROPIC_MODEL` | 随 provider | 模型名称 |
| `NEWS_AGENT_MODELS` | 仅当前模型 | `/model` 可切换的模型列表，逗号分隔 |
| `NEWS_AGENT_BASE_URL` / `OPENAI_BASE_URL` / `ANTHROPIC_BASE_URL` | 随 provider | 兼容接口根地址 |
| `WEB_SEARCH_BACKENDS` | `serper,bing,sogou,so,bilibili` | `web_search` 的搜索后端，逗号分隔；可选 `serper`、`bing`、`sogou`、`so`、`bilibili`；`serper` 需要 `SERPER_API_KEY`；反爬、超时或未配置 key 的后端会标记失败，其余结果照常融合 |
| `SERPER_API_KEY` | 无 | Serper（Google 搜索 API）密钥；未配置时 `serper` 后端标记失败，不影响其他后端 |
| `AGENT_MAX_TOOL_CALLS` | `50` | 每轮对话的工具调用上限 |
| `AGENT_MAX_STEPS` | `24` | 每轮对话的模型步骤上限 |
| `AGENT_MAX_TURN_MS` | `180000` | 每轮对话的墙钟上限（毫秒）；超时后强制用现有证据收尾 |

### 8.1 配置模型，让 TUI 能对话

命令式功能（刷新、查询、简报）不需要模型；只有 TUI 里直接输入自然语言才需要。支持 OpenAI 协议和 Anthropic 协议两类接口，配置分三步：

1. 在项目根目录编辑 `.env`（不存在就从 `.env.example` 复制一份）；
2. 填写 key、模型，必要时填写兼容接口地址；
3. 重新执行 `pnpm tui`，封面上显示“模型 xxx”即生效。

```bash
# .env
NEWS_AGENT_API_KEY=sk-...
NEWS_AGENT_MODEL=gpt-4.1-mini
# NEWS_AGENT_BASE_URL=https://api.deepseek.com/v1
```

Anthropic 兼容网关（Claude Code 风格的 `ANTHROPIC_*` 配置可以直接沿用）：

```bash
# .env
NEWS_AGENT_PROVIDER=anthropic
NEWS_AGENT_BASE_URL=http://your-gateway:3000
NEWS_AGENT_MODEL=glm-5.3-flash
NEWS_AGENT_API_KEY=...
```

也可以不写 `NEWS_AGENT_*`，直接使用 `ANTHROPIC_BASE_URL`、`ANTHROPIC_AUTH_TOKEN`、`ANTHROPIC_MODEL`；检测到任一 `ANTHROPIC_*` 就会走 Anthropic 协议。显式的 `NEWS_AGENT_PROVIDER` 优先级最高。

配置多个模型后可以在 TUI 里随时切换，无需重启：

```bash
# .env
NEWS_AGENT_MODEL=glm-5.3-flash
NEWS_AGENT_MODELS=glm-5.3-flash,glm-5.3,deepseek-v4.1-flash,deepseek-v4-pro
```

```text
/model                 # 列出可选模型，● 表示当前模型
/model deepseek-v4-pro # 立即切换，当前会话继续使用
```

切换只影响后续请求，已有对话记录保留。`/model` 也接受列表之外的名称，是否可用由网关决定。

`.env` 会在启动时自动加载；进程环境变量优先于文件，因此临时覆盖可以直接写在命令前：

```bash
NEWS_AGENT_MODEL=deepseek-chat pnpm tui
```

常见 OpenAI 兼容服务：

| 服务 | `NEWS_AGENT_BASE_URL` | 模型示例 |
| --- | --- | --- |
| OpenAI | 不填，默认 `https://api.openai.com/v1` | `gpt-4.1-mini` |
| DeepSeek | `https://api.deepseek.com/v1` | `deepseek-chat` |
| 阿里云百炼 | `https://dashscope.aliyuncs.com/compatible-mode/v1` | `qwen-plus` |
| 月之暗面 Kimi | `https://api.moonshot.cn/v1` | 按厂商文档填写 |
| 本地 Ollama | `http://127.0.0.1:11434/v1` | `qwen2.5:7b`，key 任填 |

注意事项：

- 模型必须支持函数调用（tool calling），否则只能聊天，无法联网检索或抓取页面；
- OpenAI 协议的 base URL 要写到版本路径（如 `/v1`），适配器追加 `/chat/completions`；
- Anthropic 协议的 base URL 只写到网关根地址，适配器追加 `/v1/messages`；鉴权会同时携带 `Authorization: Bearer` 与 `x-api-key`，兼容两种网关实现；
- 修改 `.env` 后需要重启 TUI。

配置正确时，直接输入“今天有哪些 AI 新闻”即可；Agent 会调用 `web_search` 检索、用 `web_fetch` 打开关键原文，并按链接回答。本地已采集新闻仍由 `/news`、`/brief`、`/sources` 等命令提供。

常见报错：

| 现象 | 原因 |
| --- | --- |
| 封面显示“填写 key 后启用问答” | key 为空，或修改后没有重启 |
| `401` | key 无效或没有权限 |
| `404` | base URL 路径不对：OpenAI 少了 `/v1`，或 Anthropic 误填了完整 `/v1/messages` |
| `400 ... tools` | 所选模型不支持函数调用 |
| 请求超时 | 网络不可达，或需要设置代理 |

## 9. 典型流程

首次使用：

```bash
pnpm news sources
pnpm news refresh
pnpm news brief --since 24h
pnpm tui
```

日常跟踪：

```bash
pnpm news refresh
pnpm news brief --since 24h
```

排查问题：

```bash
pnpm news sources              # 哪个来源失败最多
pnpm news refresh <source-id>  # 单独重跑该来源
pnpm news news --since 7d --field ai
```

## 10. 常见问题

**`refresh` 是只抓最近 24 小时的新闻吗？**
不是。采集窗口由游标决定，不是固定 24 小时：首次运行取每个订阅源最新的 20 条（可能包含数周甚至数月前的文章），之后只处理上次游标之后的新条目。`--since 24h` 只影响 `news` 和 `brief` 的查询范围。每来源单轮上限为 20 条，间隔太久或产量很大的来源可能跳过超出部分，可用 `NEWS_MAX_ITEMS` 调大并提高刷新频率。

**重复新闻怎么识别？**
两层：先按游标跳过已经处理过的条目；再按 canonical URL 与内容指纹查重，命中就用已有记录，不重复写入。计数里的“重复”包含这两种情况。

**刷新时长时间没有输出？**
每个来源开始时打印 `→ 名称 采集中…`，每保存 5 篇打印一次进度。慢站点单篇可能要十几秒，属于正常情况。

**`news` 或 `brief` 提示没有匹配新闻？**
依次检查：是否执行过 `refresh`、`--since` 窗口是否覆盖采集时间、`NEWS_DB_PATH` 是否指向同一个数据库、`--field`/`--topic` 是否过窄。

**为什么某些来源没有正文？**
`summary-only` 来源（TechCrunch、CNBC、华尔街见闻）按站点规则只保存列表信息，详情页不抓取。TUI 中会显示对应策略。

**出现 `partial` 或单篇失败？**
订阅源可用，但个别详情页超时、返回 4xx/5xx 或被 robots 拦截。失败记录在 `fetch_records`，下轮增量会自动重试，不影响其他来源。

**命令报“No matching sources”？**
`refresh` 的目标拼写错误，或该来源未启用。先用 `pnpm news sources` 确认 id。

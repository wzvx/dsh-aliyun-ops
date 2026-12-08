# dsh-aliyun-ops

![banner](assets/readme/banner.png)

## 1. 它是什么

dsh-aliyun-ops 是一个 DSH 插件：让会话里的 AI 通过**自然语言运维阿里云**。
底层调用本地安装的 [aliyun CLI](https://github.com/aliyun/aliyun-cli)（≥ 3.5.0），
你不需要记住任何 CLI 命令。

关键设计：**aliyun CLI 自带完整的 OpenAPI 元数据与机器可读帮助**，
插件直接把它当作命令目录来查询——覆盖 360+ 个产品、数千个 API，而不是人工维护的命令清单。

七个会话内工具：

| 工具 | 作用 |
|---|---|
| `aliyun_doctor` | 五层环境体检：已安装 → 版本 ≥ 3.5.0 → AI 模式 → profile → 凭据实测，每层给出确切的下一步命令 |
| `aliyun_products` | 列出/搜索 360+ 个产品（产品码 + 官方中文名），支持中文关键词 |
| `aliyun_search` | **搜索某产品的 API**（CLI 原生支持中文关键词，如「欠费」「快照」） |
| `aliyun_params` | 查某个 API 的完整参数表：名称/类型/必填/说明/示例 + 官方命令示例 |
| `aliyun_run` | 带护栏执行一次 API 调用；写操作可先 `dryRun` 预览，支持 `pager`/`query` |
| `aliyun_discover` | 探测账号实际在用的产品 |
| `aliyun_recommend` | 精选高频指令包（日常巡检 / 常见维护 / 高危） |

![flow](assets/readme/flow.png)

**安全立场**：CLI 本身会执行任何交给它的命令，所以护栏由插件负责——
删除/释放/重启类 API 第一次调用会被拒（ERROR guarded），必须复述命令与影响后确认；
**AccessKey 永不进入对话**：`aliyun configure` 在你自己的终端完成，插件只验证结果。

## 2. 快速开始

安装（DSH 插件命令，或在插件面板里搜索 `dsh-aliyun-ops`）：

```bash
dsh plugin --profile desktop add dsh-aliyun-ops
```

1. 在 DSH 中安装本插件，技能 `aliyun-ops` 会自动装到 `~/.dsh/skills`；
   插件同时会**自动开启 aliyun CLI 的全局 AI 模式**（`aliyun configure ai-mode enable`），
   你在自己终端里直接敲 `aliyun` 也是结构化错误 + 紧凑帮助的 Agent 友好输出。
2. 对 AI 说「帮我检查 aliyun 环境」→ `aliyun_doctor` 逐层报告缺什么、跑什么命令补齐。
3. 按指引在**你的终端**完成 `aliyun configure`（AK 只出现在你的终端）。
4. 再说「看看我账号里有什么资源」→ `aliyun_discover` + `aliyun_recommend`。
5. 之后直接用自然语言：「有没有欠费的实例」「列一下快照」「配个 CPU 告警」——
   AI 会自己 `aliyun_search` 找到正确的 API 和参数再执行。

## 3. 配置（可选，插件配置面板）

| 字段 | 默认 | 说明 |
|---|---|---|
| `profile` | 空 | 默认使用的 CLI profile（`--profile`） |
| `region` | 空 | 默认 region id（`--region`） |
| `aiMode` | `on` | **每次调用 CLI 时**注入 `ALIBABA_CLOUD_CLI_AI_MODE=1`；`off`=0；`auto`=交给 CLI 自动探测 |
| `enableAiMode` | `true` | **一次性**开启 CLI 自身的全局 AI 模式（落盘 `~/.aliyun/ai-mode.json`）。`false` = 插件完全不碰你的全局 CLI 配置 |
| `readOnly` | `false` | 只放行读 API，写/删一律拒绝且无确认逃生口 |
| `timeoutMs` | `30000` | 单次 CLI 超时（5000–300000） |
| `maxOutputChars` | `18000` | 工具输出的最大字符数，超出截断并提示加过滤参数 |
| `extraBlockedVerbs` | 空 | 追加到高危动词黑名单的前缀（如 `migrate`） |
| `aliyunPath` | 空 | 指定 aliyun 可执行文件路径（默认 where.exe/which 自动解析并缓存） |
| `language` | 空 | CLI 帮助语言（`en` / `zh`） |
| `cacheDir` | 空 | API 目录缓存目录（默认 `~/.dsh/plugin-data/aliyun-ops`） |

## 4. 工作原理

- **命令目录来自 CLI 本身**：`--help-all` / `--help-search` / `--help --cli-output json`
  提供产品表、API 清单与参数表；插件只做解析、缓存与呈现。
- **中文关键词可用**：`aliyun_search {product:"ecs", keyword:"欠费"}` 直接命中 `ReActivateInstances`。
- **全局 AI 模式归插件管**：`aiMode` 管「插件发起的每次调用」（进程级环境变量），
  `enableAiMode` 管「一次性把 CLI 的全局 AI 模式打开」（落盘 `~/.aliyun/ai-mode.json`），两者正交。
- 本地 `spawn` 数组参数调用 CLI（无 shell 拼接注入面）；Windows npm shim（.cmd）安装自动走
  cmd.exe 包装回退；AI 模式按 [官方文档](https://help.aliyun.com/zh/cli/ai-mode) 以环境变量注入。
- 高危动词黑名单覆盖 kebab 与 PascalCase 两种写法（`delete-instance` 与 `DeleteInstance` 都会被拦）。
- 输出稳定错误前缀供 AI 分支处理：`ERROR not-installed | guarded | forbidden | timeout | cli-error | bad-args | bad-product | no-result`。
- 目录查询结果按产品缓存 30 分钟（内存 + 磁盘，磁盘写入用临时文件 + rename 保证原子性）。

## 5. License

MIT

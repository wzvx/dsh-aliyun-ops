![banner](assets/readme/banner.png)

<p align="center">
  <strong>简体中文</strong> · <a href="README.en.md">English</a>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/license-MIT-blue" alt="License MIT">
  <img src="https://img.shields.io/badge/node-%3E%3D22-brightgreen" alt="Node.js >= 22">
  <img src="https://img.shields.io/github/v/release/wzvx/dsh-aliyun-ops?label=release" alt="GitHub release">
</p>

---

## 1. 它是什么

dsh-aliyun-ops 是一个 DSH 插件：让会话里的 AI **用自然语言运维阿里云**。
底层调用本地安装的 [aliyun CLI](https://github.com/aliyun/aliyun-cli)（≥ 3.5.0），你不需要记住任何命令。

和「自己翻文档敲命令」的区别：

- 说一句「重启这台实例」「配个 CPU 告警」，AI 自己去查正确的 API 和参数，组装好再执行；
- 命令目录直接来自 CLI 自带的 OpenAPI 元数据：360+ 个产品、数千个 API，与官方同步，不是人工维护的清单；
- 「欠费」「快照」这类中文关键词也能直接搜到 API（aliyun CLI 原生支持）；
- 删除 / 释放 / 重启类高危操作第一次调用会被拒绝，AI 复述命令与影响、你确认后才放行；
- AccessKey 永不进入对话：配置在你自己的终端完成，插件只验证结果；
- 装好即带 `aliyun-ops` 技能，AI 自动知道怎么用这七个工具。

七个会话内工具：

| 工具 | 你得到什么 |
|---|---|
| `aliyun_doctor` | 五层环境体检：装没装 → 版本 → AI 模式 → profile → 凭据实测，每层给出确切的下一步命令 |
| `aliyun_products` | 列出 / 搜索 360+ 产品（产品码 + 官方中文名），中文关键词可用 |
| `aliyun_search` | 按关键词搜某产品的 API，如「欠费」直接命中 ReActivateInstances |
| `aliyun_params` | 一个 API 的完整参数表：名称 / 类型 / 必填 / 说明，附官方命令示例 |
| `aliyun_run` | 带护栏执行一次调用：写操作可先 dryRun 预览，支持分页与结果过滤 |
| `aliyun_discover` | 探测你账号实际在用哪些产品 |
| `aliyun_recommend` | 精选指令包：日常巡检 / 常见维护 / 高危操作 |

## 2. 效果预览

下面是一次真实会话（账号信息已打码）：

```text
你：帮我检查一下 aliyun 环境
AI：[aliyun_doctor]
    aliyun doctor — all checks passed
    [PASS] installed: C:\Users\you\aliyun-cli\aliyun.exe
    [PASS] version: CLI 3.6.0 (>= 3.5.0, AI mode available)
    [PASS] ai-mode: AI mode enabled (structured errors, compact help)
    [PASS] profile: profiles configured: default
    [PASS] credential: credentials work, identity: ****

你：有没有欠费回收后可以重新激活的 ECS 实例？
AI：[aliyun_search { product: "ecs", keyword: "欠费" }]
    → ReActivateInstances  重新启动一台已过期或欠费回收的按量付费 ECS 实例
    [aliyun_params] 拿到参数表 → [aliyun_run] 组装命令执行

你：把 i-bp1n0gqol9v 这台实例重启一下
AI：[aliyun_run RebootInstance --InstanceId i-bp1n0gqol9v]
    ERROR guarded: 高危操作。请向用户复述命令与影响，确认后带 confirm:true 重新执行。
    →（你回复「确认」）→ 执行成功
```

## 3. 快速开始

### 3.1 前置条件

| 依赖 | 要求 | 说明 |
|---|---|---|
| DSH | 桌面版 profile | 插件运行环境 |
| aliyun CLI | ≥ 3.5.0 | 唯一底层依赖；插件会自动开启它的 AI 模式 |
| 阿里云账号 | 一对 AccessKey | 稍后在你自己的终端配置，不进对话 |

### 3.2 安装

```bash
dsh plugin --profile desktop add dsh-aliyun-ops
```

若包名一时解析不到（npm 发布后 registry 传播延迟），可直接改用 GitHub 仓库安装：

```bash
dsh plugin --profile desktop add github:wzvx/dsh-aliyun-ops
```

也可以在 profile 的 `package.json` 依赖里直接加 `"dsh-aliyun-ops": "github:wzvx/dsh-aliyun-ops"` 再 `pnpm install`。

### 3.3 首次使用

1. 装好插件后，对 AI 说「帮我检查 aliyun 环境」，`aliyun_doctor` 逐层报告缺什么、该跑什么命令补齐。
2. 按指引在**你自己的终端**完成 `aliyun configure`（AccessKey 只出现在你的终端）。
3. 说「看看我账号里有什么资源」，AI 会用 `aliyun_discover` + `aliyun_recommend` 给出针对你资源的巡检指令包。
4. 之后直接用自然语言：「有没有欠费的实例」「列一下快照」「配个 CPU 告警」。

### 3.4 可选配置（插件设置面板）

| 字段 | 默认 | 说明 |
|---|---|---|
| `profile` | 空 | 默认使用的 CLI profile（`--profile`） |
| `region` | 空 | 默认 region id（`--region`） |
| `aiMode` | `on` | 插件发起的每次调用注入 AI 模式环境变量；`off`=关；`auto`=交给 CLI 自动探测 |
| `enableAiMode` | `true` | 一次性开启 CLI 自身的全局 AI 模式；`false` = 插件完全不碰你的全局 CLI 配置 |
| `readOnly` | `false` | 只放行读 API，写 / 删一律拒绝且无确认逃生口 |
| `timeoutMs` | `30000` | 单次 CLI 调用超时（5000–300000） |
| `maxOutputChars` | `18000` | 工具输出最大字符数，超出截断并提示加过滤参数 |
| `extraBlockedVerbs` | 空 | 追加到高危动词黑名单的前缀（如 `migrate`） |
| `aliyunPath` | 空 | 指定 aliyun 可执行文件路径（默认自动解析并缓存） |
| `language` | 空 | CLI 帮助语言（`en` / `zh`） |
| `cacheDir` | 空 | API 目录缓存目录（默认 `~/.dsh/plugin-data/aliyun-ops`） |

### 3.5 验证

再让 AI 跑一次 `aliyun_doctor`：五层全 PASS 即就绪。或直接试一句「列一下华东 1 区的 ECS 实例」。

## 4. 设计取舍

- **命令目录来自 CLI 本身**：官方更新 API，你立刻就能搜到；插件只做解析、缓存与呈现，不存在「清单过期」。
- **护栏做在插件层**：CLI 会执行任何交给它的命令，所以高危动词（20 个前缀，kebab 与 PascalCase 两种写法都拦）第一次调用直接拒绝，复述 + 确认才放行；更保守可开 `readOnly`。
- **AccessKey 永不进对话**：`aliyun configure` 在你自己的终端完成，插件只跑一次只读探针验证凭据可用——聊天记录里永远不会出现密钥。
- **两个 AI 模式开关各管各的**：`aiMode` 管「插件发起的每次调用」，`enableAiMode` 管「一次性打开 CLI 的全局 AI 模式」。后者设为 `false`，插件完全不写你的全局配置。
- **写操作可以先看后跑**：`dryRun` 预览组装好的请求但不发送，确认无误再真正执行。

## 5. 卸载与回滚

卸载：在 profile 插件面板中禁用 / 移除，或：

```bash
dsh plugin --profile desktop remove dsh-aliyun-ops
```

插件在机器上留下的全部三处数据：

| 位置 | 内容 | 想清掉的话 |
|---|---|---|
| `~/.dsh/skills/aliyun-ops/` | 捆绑的 aliyun-ops 技能（带 managed 标记，只归本插件管） | 手动删除目录即可 |
| `~/.dsh/plugin-data/aliyun-ops/` | API 目录缓存 | 直接删，无副作用 |
| `~/.aliyun/ai-mode.json` | 一次性开启的 CLI 全局 AI 模式 | `aliyun configure ai-mode disable` |

AccessKey 从未被插件存储（都在 CLI 自己的配置里），卸载不涉及凭据清理。

## 6. 常见问题

**报 ERROR not-installed 或版本太低？**
让 AI 跑 `aliyun_doctor`，它会按你的系统给出安装 / 升级命令；CLI 版本需 ≥ 3.5.0（AI 模式的最低要求）。

**ERROR guarded 是什么意思？**
该 API 命中高危动词（delete / release / reboot 等）。让 AI 复述命令与影响，你确认后它才会带 confirm 执行；不想确认就让它给只读替代方案。

**输出被截断？**
结果超过 `maxOutputChars` 会截断并提示。让 AI 加分页参数或 `--query` 过滤重查，也可以在面板调大该值。

**中文关键词搜不到 API？**
个别产品的元数据只有英文描述，换英文关键词再搜一次；不确定产品码时先用 `aliyun_products` 查。

**不想让插件碰全局 CLI 配置？**
把 `enableAiMode` 设为 `false`，插件就不再写 `~/.aliyun/ai-mode.json`，其余功能不受影响。

**`dsh plugin add` 装不上？**
npm 刚发布后 registry 传播需要几分钟，稍候重试；或直接用 3.2 节的 GitHub 安装方式。

## 7. License

MIT © wzvx

---
name: aliyun-ops
description: 用自然语言运维阿里云：查 API 目录、带护栏执行 CLI 命令、按账号资源推荐指令。当用户提到 阿里云/aliyun/Alibaba Cloud/ECS/OSS/RDS/Redis/VPC/云服务器/安全组/快照/巡检/欠费/续费/域名解析/报警规则，或说"看看我的云资源/帮我重启实例/查一下 bucket/配一下报警"，需要 aliyun_products / aliyun_search / aliyun_params / aliyun_run / aliyun_doctor / aliyun_discover / aliyun_recommend 时使用。
---

# aliyun-ops：自然语言运维阿里云

本技能由 dsh-aliyun-ops 插件托管安装，配合插件注册的七个工具使用。
底层是本地 aliyun CLI（≥3.5.0，AI 模式 + JSON 输出），**CLI 自带的 OpenAPI 元数据就是命令目录**——
不要凭记忆写命令，先查目录。

## 0. 核心原则（最重要）

**aliyun CLI 3.5+ 自带完整 API 目录与机器可读帮助**，所有命令的真实名称、参数、中文说明都能现场查到：

| 想知道 | 用哪个命令 |
|---|---|
| 某个产品有哪些 API | `aliyun <product> --help-all --cli-output json` |
| 某个产品里含"欠费/快照"的 API | `aliyun <product> --help-search <关键词> --cli-output json`（**关键词支持中文**） |
| 某个 API 的参数名/类型/必填 | `aliyun <product> <Api> --help --cli-output json` |
| 有哪些产品 | `aliyun --help-all --cli-output json`（360+ 个产品码 + 中文名） |

所以：**不要猜命令名、不要猜参数名**。先 `aliyun_search` 找到 API 名，再 `aliyun_params` 确认参数，最后 `aliyun_run` 执行。

## 1. 工具选择决策表

| 用户意图 | 工具链 |
|---|---|
| 首次使用 / 装环境 / 认证报错 | `aliyun_doctor` → 按每层 next 引导 |
| 不确定某个产品有没有命令 | `aliyun_products {keyword}` |
| 不知道该用哪个 API | `aliyun_search {product, keyword}`（中文关键词最有效） |
| 不知道参数叫什么 | `aliyun_params {product, api}` |
| 查/改云资源 | `aliyun_run` |
| "我账号里有什么资源" | `aliyun_discover` → `aliyun_recommend` |
| 命令报错说找不到 | `aliyun_search` 重新查（见第 4 节） |

## 2. 首次使用流程（装环境 + 认证）

1. 跑 `aliyun_doctor`，逐层念结果：installed → version → ai-mode → profile → credential。
2. CLI 未装：把 doctor 给出的平台安装命令（winget/brew/脚本）原样给用户。
3. **凭据配置只发生在用户自己的终端**：让用户自己运行 `aliyun configure`。
   绝不索要、绝不转述 AccessKey——用户若要贴 AK 到对话里，明确拒绝并说明风险。
4. **AI 模式插件默认已经帮你开好了**：插件激活时会自动执行 `aliyun configure ai-mode enable`
   （写入全局 `~/.aliyun/ai-mode.json`），你终端里直接敲 `aliyun` 也是 AI 模式输出。
   若 doctor 报 ai-mode 层 WARN，说明自动开启失败——此时让用户手动跑 `aliyun configure ai-mode enable`。
5. 用户配好后重跑 `aliyun_doctor` 验证 credential 层 PASS。
6. 跑 `aliyun_discover` 盘点产品，再用 `aliyun_recommend` 端出该产品的精选指令。

## 3. aliyun_run 安全规则（硬性）

1. 参数即 CLI 片段：`product`=产品码（ecs/rds/r-kvstore/alidns…），`verb`=API 名（DescribeInstances，
   camel 与 kebab 两种写法 CLI 都接受），`args`=按序 CLI 参数（**参数名必须来自 `aliyun_params`**）。
2. **高危 API**（Delete*/Release*/Remove*/Terminate*…）第一次调用会被拒（ERROR guarded）。
   必须先用一句话向用户复述"将执行的完整命令 + 影响"，征得同意后才能带 `confirm: true` 重调。
   跳过复述直接 confirm 是违规。
3. 写操作建议先 `dryRun: true` 预览请求（CLI `--cli-dry-run`，不发真实请求），再确认执行。
4. 插件配置 readOnly 时写操作一律拒绝、无逃生口；此时不要试图绕过，告知用户改配置。
5. `configure`/`utils` 产品永远禁止（防改凭据/防起服务）。
6. 分页结果多时用 `pager: true`；只要部分字段用 `query: "..."`（JMESPath）；
   输出被截断时加过滤参数（--InstanceId/--PageSize/--NextToken）缩小查询。

## 4. 命令报错怎么办

`aliyun_run` 返回 `ERROR cli-error` 且提示 InvalidAction / Command not found 时，
**不要换个名字瞎试**——直接 `aliyun_search {product, keyword}` 查真实 API 名，
再用 `aliyun_params` 确认参数，重新调用。

## 5. 精选入口与完整目录

`aliyun_recommend {product}` 给的是**精选子集**（高频巡检/维护/高危），条目即现成的 `aliyun_run` 参数，
`<占位符>` 需要用上一条查询结果里的真实资源 ID 替换。
**该产品全部 API**（数百个）用 `aliyun_search {product}` 查看。

## 6. 解析注意

- 工具输出是解析友好的 JSON/结构化文本；错误带稳定前缀
  （ERROR not-installed / guarded / forbidden / timeout / cli-error / bad-args / bad-product / no-result），
  按 prefix 分支处理。
- CLI 的 AI 模式输出结构官方不保证向前兼容：按字段名取值，不按位置或文案。

<!-- dsh-aliyun-managed:0.3.0 -->

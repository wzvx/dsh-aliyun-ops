# Changelog

本项目所有显著变更记录在此文件。格式参考 [Keep a Changelog](https://keepachangelog.com/)，版本遵循 SemVer。

## 0.3.0 - 2026-12-08

### Added
- **插件默认开启 aliyun CLI 的全局 AI 模式**：激活时自动执行 `aliyun configure ai-mode enable`
  （写入全局 `~/.aliyun/ai-mode.json` = `{"enabled":true}`，幂等）。
  新增模块 `lib/ai-mode.js`（`parseAiModeShow` / `ensureAiMode`，永不抛错）。
- 新增插件配置 `enableAiMode`（默认 `true`，**opt-out** 语义：只有显式 false 才禁用）。
  与既有 `aiMode` 正交：`aiMode` 管每次调用的进程级环境变量，`enableAiMode` 管 CLI 的全局落盘配置。

### Changed
- `aliyun_doctor` 的 ai-mode 层改为自愈：AI 模式被手动关掉时，doctor 会自动重新开启并报 PASS；
  `enableAiMode:false` 时保持只读检查（关闭 = WARN + 手动命令提示）。
- 版本号 0.2.0 → 0.3.0；skill 管理标记同步到 `dsh-aliyun-managed:0.3.0`。
- GitHub 发布：`https://github.com/wzvx/dsh-aliyun-ops`（public，topic `dsh` + `dsh-plugin`，release `v0.3.0`）。**npm 按用户要求暂缓**。

## 0.2.0 - 2026-12-08

### Changed（破坏性）
- **命令目录的真相源改为 aliyun CLI 自身**：新增 `lib/catalog.js`，通过
  `--help-all` / `--help-search` / `--help --cli-output json` 读取产品表、API 清单与参数表。
- 删除 v1 的 57 条人工菜谱（实测 43 条中 9 条动词不存在、3 个产品码错误），
  精选入口缩减为 48 条并全部用真实 API 名。
- `aliyun_run` 不再传 `--output json`（CLI 3.6.0 已拒绝该写法），默认输出即 JSON。

### Added
- 新工具 `aliyun_products`（列出/搜索 360+ 产品，中文关键词）
- 新工具 `aliyun_search`（产品内 API 搜索，**支持中文关键词**）
- 新工具 `aliyun_params`（API 完整参数表 + 官方命令示例）
- `aliyun_run` 新增 `dryRun`（`--cli-dry-run` 预览请求）、`pager`（`--pager` 合并分页）、
  `query`（`--cli-query` JMESPath 过滤）、`yes`（`--yes` 跳过交互确认）
- API 目录缓存：内存 + 磁盘（30 分钟 TTL，磁盘写入 tmp+rename 原子）
- 插件配置新增 `language`、`cacheDir`

### Fixed
- **PascalCase 高危 API 漏检**：v1 只匹配 kebab 前缀，`DeleteInstance` 会绕过护栏；
  v2.0 归一化后匹配，两种写法都能拦。
- 产品码修正：Redis `kvstore` → `r-kvstore`，DNS `dns` → `alidns`，OSS 走 `ossadmin`。
- 凭据探针改用 `sts GetCallerIdentity`（旧的 `get-caller-identity` + `--output json` 在 3.6.0 报错）。

## 0.1.0 - 2026-12-08

首版（未发布）。

### Added
- 四个会话内工具：`aliyun_doctor`（五层环境体检）、`aliyun_run`（带护栏执行 CLI）、
  `aliyun_discover`（账号产品盘点）、`aliyun_recommend`（按产品推荐指令包）
- 安全护栏：高危动词前缀黑名单 + `confirm:true` 确认逃生口、`configure`/`utils` 整体禁止、readOnly 模式
- 捆绑 `aliyun-ops` 技能（managed 自装到 `~/.dsh/skills`）
- Windows .cmd（npm shim）安装的 cmd.exe 包装回退；AI 模式环境变量注入（on/off/auto）
- 62 个纯离线测试；stub CLI 端到端冒烟通过

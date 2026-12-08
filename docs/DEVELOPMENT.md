# dsh-aliyun-ops 开发交接

> 给下一个开发 session 的「项目记忆」。发版或收工时更新；新 session 开场先读这份文档，再读
> `CHANGELOG.md` 最近条目与 `git log --oneline -10`（git init 后）。最后更新：2026-12-08（0.3.1 已发布 GitHub + npm）。

## 1. 当前状态

| 项 | 值 |
|---|---|
| 仓库 | `D:\Documents\deepseek-harness\default-workspace\dsh-aliyun-ops`（git 已初始化，远端 `https://github.com/wzvx/dsh-aliyun-ops`） |
| npm | **已发布** `dsh-aliyun-ops@0.3.1`（npm 首发；registry shasum `d78f3d7bbf124a80edc95801463e5e5be5634315` 与本地 `npm pack` 一致；本机 npm 账号 eli.zhang 直发。注意：发版后本文件有 bookkeeping 提交，本地 `npm pack` 的 shasum 会 ≠ 线上 0.3.1（仅差本文件），属预期，下次发版 bump 后自然对齐 |
| 版本 | **0.3.1**（package.json；0.3.1 = README 双语拆分 + 新头图 + npm 首发，代码与 0.3.0 相同） |
| git | `v0.3.1` 打在 release commit `5b1b4f9`（`git show v0.3.1:package.json` 已核 = 0.3.1）；`v0.3.0` 在 `48c6c7b` |
| 测试 | `node --test` → **95/95** 通过（~2.2s，纯离线，spawnImpl 注入，无网络无真实 CLI） |
| README | 中英可切换双文档 `README.md`(zh) + `README.en.md`(en)，顶部互链；`readme_lint` 双 0 error；头图 `banner.png` / `banner-en.png`（diagonal/sunset）；`flow.png` 已删 |
| 本地 DSH | 以 `link:` 方式装入 desktop profile（`~/.dsh/profiles/desktop/package.json` 的 dependencies **和** `dsh.profile.bundles` 双登记，pnpm install 完成）；改完代码按 profile 插件面板的刷新按钮重载 |
| 插件市场 / Release | GitHub release `v0.3.1` 已发（仓库 public，topic `dsh`+`dsh-plugin`）；npm `0.3.1` 已发。市场待仓库满 24h 后开 PR：条目 `data/plugins/wzvx__dsh-aliyun-ops.yml`，category 选 `tools`（给模型加工具/能力） |
| 真实 CLI 冒烟 | 已做（本机 aliyun CLI **3.6.0** + RAM 用户 wei.zhang：七工具全通过，目录 363 产品 / ecs 304 API / 中文搜索命中 / 45 参数表 / dry-run 预览 / 护栏拦截；`verify-recipes.js` 核对 48/48 API 名） |

## 2. 架构地图

无 client.js / 无 Web 面板（v1 形态：会话内工具 + 捆绑 skill）。全部只用 Node 内置能力，不 import `@deepseek-ai/*`。

| 文件 | 职责 |
|---|---|
| `index.js` | Cordis host 入口：`inject=['tools']`、config 规范化（clamp/枚举兜底）、注册 7 工具并挂 dispose 到 `ctx.effect`、skill 自装（detached）、**全局 AI 模式自举（detached）** |
| `lib/cli.js` | **唯一 spawn 点** `runCli(argv, opts)`：where.exe/which 解析并进程内缓存、AI 模式环境变量注入（on/off/auto）、超时 kill、输出截断、Windows .cmd 的 cmd.exe 包装回退（同步 + 异步双路）、`spawnImpl`/`cliResolver` 注入供测试 |
| `lib/guard.js` | 安全护栏 `inspectCommand`：产品/动词/参数字符集与长度校验、`configure/utils` 禁止、高危动词前缀黑名单（20 个，可配置扩展）、readOnly 只放行 read 前缀。**纯判定，不执行** |
| `lib/doctor.js` | 五层体检：installed → version(≥3.5.0) → ai-mode → profile → credential（`sts get-caller-identity` 实测）；每层产出 {id,status,detail,next}，next 是给用户的确切命令 |
| `lib/products.js` | 内置目录：10 产品探测命令（ecs/oss/vpc/rds/kvstore/sls/cms/ram/cdn/dns）+ 别名表 + 三组推荐菜谱（daily/maintain/danger，条目即 aliyun_run 参数） |
| `lib/tools.js` | 四工具定义（`buildToolDefs({cfg, runImpl})`）：aliyun_doctor / aliyun_run / aliyun_discover / aliyun_recommend；**confirm 逃生口在这里**，guard 拒绝 + `confirm:true` 才放行 |
| `lib/ai-mode.js` | **全局 AI 模式开关**：`parseAiModeShow` 解析 `configure ai-mode show` 的 JSON（读不出就 null，不猜）；`ensureAiMode` 先 show 后 enable 再复验，幂等；永不 throw，失败一律 `failed:<msg>` |
| `lib/skill-install.js` | skill 托管自装（照 dsh-deepwiki 模式）：managed marker 所有权判定，'installed'/'updated'/'skipped-foreign'/'failed:*'，绝不 throw |
| `skill/SKILL.md` | `aliyun-ops` 技能：触发路由、首次使用流程、安全规则、AI 模式解析注意；**最后一行是 managed marker** |
| `test/` | cli(10)/doctor(11)/guard(13)/plugin(9)/skill-install(5)/smoke(6)/tools(20)/catalog(10)/ai-mode(11) = 95 |
| `.tmp-smoke/` | stub CLI E2E 冒烟（gitignored，一次性，可重建，见第 3 节与第 6 节） |

数据落点：插件自身无数据目录；唯一落盘是 skill → `~/.dsh/skills/aliyun-ops/SKILL.md`。

## 3. 常用命令

```bash
# 静态检查 + 全量测试（基线 95/95）
node --check index.js && for f in lib/*.js; do node --check $f || exit 1; done
node --test

# stub CLI E2E 冒烟（.tmp-smoke/ 已存在；换机器或删掉后需重建 3 个文件：
# aliyun.cmd -> node stub.js、stub.js（按命令名回固定 JSON）、run.js（导入 lib 真跑四工具，
# 并把 process.env.PATH 设成 Windows 风格分号 PATH 指向 stub 目录 + node 目录））
node .tmp-smoke/run.js

# README 校验（readme-user-facing 技能的 readme_lint）
# 本地重载插件（改代码后，二选一）
#   1) DSH 界面 → profile 插件面板 → 刷新按钮
#   2) 会话内：plugin_manager set_bundle dsh-aliyun-ops enabled=false 然后 enabled=true
```

## 4. 发布流程（简版）

完整流程见技能 `dsh-plugin-publish` 与 `publish-gate`。**本仓库发布前置**：先 `git init` + 首个 commit + GitHub 远端（publish-gate 会查）。之后按标准链：版本号 → CHANGELOG → 测试/门禁 → pack shasum → commit/tag/push → npm publish → 校验 dist.shasum → gh release → 回来更新本文件第 1 节。

## 5. 关键设计与坑（改代码前先看）

- **Node ≥20.12/22/24 对 .cmd/.bat 的 spawn 是同步抛 EINVAL**（CVE-2024-27980 加固），不触发 `error` 事件。cmd.exe 包装回退必须同时挂在**同步 catch**（`lib/cli.js` 的 `spawnViaCmd`）与异步 `error` 监听两处。这是真实冒烟抓出来的，删任何一半都会在 Windows npm-shim 安装上回归。
- **guard 的 guarded 拒绝 verdict 里必须带 `verb`**：`aliyun_run` 在 `confirm:true` 放行后用 `verdict.verb` 重建 argv；丢了它 argv[1] 会是 undefined（真实回归过）。
- **confirm 逃生口在 tools.js 不在 guard.js**：guard 判定不可变（readOnly 时连 confirmable 都不返回）；工具层看到 `confirmable && args.confirm===true` 才继续。
- **`ctx.effect` 回调必须「调用」dispose() 而非「返回」它**：写成 `() => dispose` 会让 toggle off/on 后下一次 apply 死于 already registered。
- **真实 ctx Proxy 对未注入属性读取会 throw**（连 `ctx.logger?.` 都不豁免）：say() 全程 try/catch；`inject` 保持 `['tools']`——宿主没有 'log' provider，声明了会卡在 pending。
- **AK 永不进对话**：`configure`/`utils` 产品整体禁止（防改凭据/防起本地服务）；doctor 只**验证**凭据结果，配置引导永远是「在你自己的终端跑 `aliyun configure`」。改 doctor/guard 时不得破坏这条线。
- **CLI AI 模式输出官方不保证向前兼容**：解析一律按字段名取值，不按位置/文案；错误分支只依赖插件的稳定前缀（`ERROR not-installed | guarded | forbidden | timeout | cli-error | bad-args | bad-product`）。
- **`output.render` 契约是 `(args, value) => [{type:'text', text}]`**：execute 返回裸字符串会让宿主 `content.some is not a function`（dsh-deepwiki 同款教训）。
- **CLI 路径解析**：`where.exe` 结果进程内缓存（`clearCliPathCache()` 供测试）；显式 `aliyunPath` 配置 / `ALIYUN_CLI_PATH` 环境变量优先；测试一律走 `cliResolver` 注入，不碰真实 PATH。
- **编辑陷阱**：`lib/tools.js` 与 `test/tools.test.js` 曾含相同代码块，edit 用短 old_string 命中了错误文件。改这仓库时 old_string 必须文件内唯一，改完 grep 验证落点。
- **skill managed marker（`<!-- dsh-aliyun-managed:<version> -->`）必须是 SKILL.md 最后一行**；所有权 = 全文 contains 检查（第一行是 frontmatter，首行检查会把自家文件误判为 foreign）。
- doctor 的 `configure list` 在部分 CLI 版本下「跑了但没 profile」也会非零退出：两个分支都要先解析 stdout 的 profile 名单（解析出名单=pass/fail，真读不到=warn）。
- **`aliyun configure get` 会打印明文 `access_key_secret`**（实测输出里直接有 `access_key_secret` 字段）。永远不要调用它，也不要把它的输出放进任何工具返回——本仓库只用 `configure ai-mode show` 和 `configure list`（后者把 AK 打成 `AK:***J6Q`）。
- **CLI 的全局 AI 模式是全局的、不分 profile**：`configure ai-mode enable --profile default` 写的仍是 `~/.aliyun/ai-mode.json`（实测 md5 变化确认）。所以插件的 `enableAiMode` 开关是全局效果，不存在「只给某个 profile 开」。
- **AI 模式开关会改变帮助输出的形状**：开启时 `--help-all --cli-output json` 是紧凑单行 JSON 且**没有** `aiModeHint` 字段；关闭时是缩进 JSON 且**多出** `aiModeHint`。目录解析一律按字段名取（`products`/`apis`/`parameterSets.camel`），两种形状实测都能解析（products=363 / params=45 不变）。
- **`configure ai-mode enable` 是幂等的**（连续两次 exit 0），但插件仍然先 `show` 再决定是否 `enable`，并在 enable 后**复验** `show` 的 `enabled`——不信任「命令退出码 0 就等于生效」。
- **doctor 的 profile 解析要跳过表头和分隔线**：CLI 3.6.0 的 `configure list` 是表格（`Profile | Credential | ...` / `--------- | ...` / `default * | AK:***J6Q | ...`），v0.2.0 的正则把前两行当成了 profile 名（doctor 显示 `profiles configured: Profile, ---------`）。v0.3.0 改成逐行判定：分隔线行跳过、下一行是分隔线的（即表头行）跳过。

## 6. 已知限制与下一步候选

- [x] **真实 aliyun CLI 端到端冒烟**（本机 CLI 3.6.0 已完成，见第 1 节）→ 剩余：把 `.tmp-smoke/` 的真实 E2E 脚本移进 `test/fixtures/` 并加 `npm run smoke:real`。
- [x] **git init + 首个 commit + GitHub 远端**（已完成：远端 `wzvx/dsh-aliyun-ops`，topic `dsh` + `dsh-plugin`）。
- [ ] **npm 发布 + 市场上架**：npm 按用户要求暂缓（包名 `dsh-aliyun-ops` 未占用，可从 0.3.0 起）；市场 PR 需仓库满 24 小时后开（条目 `data/plugins/wzvx__dsh-aliyun-ops.yml`，category `tools`）。
- [ ] **publish-gate 体检 → npm 发布 → 市场上架**（走对应技能）。
- [ ] **把 .tmp-smoke 的 stub CLI 移进 test/fixtures/**：目前冒烟脚本是 gitignored 一次性文件，新 clone 没有；固化后任何人都能跑 E2E 冒烟。
- [ ] **二期 Web 面板**（onboarding 向导 / 推荐卡片）：动手前必读技能 `dsh-panel-plugin-rules`（bundle 顶层零声明、dispose 挂 effect、半挂载 ctx 守卫、拨动开关联调），参考 dsh-deepwiki 的 client.js + webServer 接线。
- [ ] **产品目录扩充**（nas/ons/dts/…）与推荐菜谱沉淀：改 `lib/products.js` 一处即可，注意 smoke 测试要求每产品 ≥4 条菜谱。
- [ ] **长任务/等待类命令**（wait-*、批量轮询）目前只透传超时，可考虑封装轮询或引导用户用服务端 wait API。
- [ ] discover 探测命令与各产品真实 CLI 子命令的一致性复核（部分命令名以 `aliyun <product> --help` 实测为准）。
- [ ] `enableAiMode` 目前只在**插件激活时**自举一次；若用户在 CLI 里手动 `configure ai-mode disable`，要等下次插件重载才会被恢复（doctor 调用时也会自愈，见 `lib/doctor.js` ai-mode 层）。
- [ ] 二期可做「插件面板上的 AI 模式开关」，让用户可视化地 toggle `enableAiMode`（现在只能在插件配置 JSON 里改）。

## 7. 新 session 开场清单

1. 读本文档 → `CHANGELOG.md` 最近条目 → `git log --oneline -10`。
2. `node --test` 确认基线 **95/95**；对不上以实际为准并更新第 1 节。
3. 确认本地安装状态：desktop profile 的 package.json 仍有 `dsh-aliyun-ops` link 依赖且 bundles 里有它；插件面板里插件可见。
4. 向用户复述：当前版本、测试数、第 6 节未完成项中与本任务相关的部分，再动代码。
5. 收工/发版时更新第 1、6 节并提交；发布类变更走对应技能并回写本文档。

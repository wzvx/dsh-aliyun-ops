![banner](assets/readme/banner-en.png)

<p align="center">
  <a href="README.md">简体中文</a> · <strong>English</strong>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/license-MIT-blue" alt="License MIT">
  <img src="https://img.shields.io/badge/node-%3E%3D22-brightgreen" alt="Node.js >= 22">
  <img src="https://img.shields.io/github/v/release/wzvx/dsh-aliyun-ops?label=release" alt="GitHub release">
</p>

---

## 1. What is this

dsh-aliyun-ops is a DSH plugin that lets the AI in your session **operate Alibaba Cloud in natural
language**. Under the hood it calls the locally installed [aliyun CLI](https://github.com/aliyun/aliyun-cli)
(>= 3.5.0), so you never need to memorize a single command.

What you get compared to reading docs and typing commands yourself:

- Say "reboot this instance" or "set a CPU alarm" — the AI looks up the right API and parameters,
  assembles the call, and runs it.
- The command catalog comes from the CLI's own OpenAPI metadata: 360+ products and thousands of APIs,
  always in sync with the official side instead of a hand-kept list.
- Chinese keywords like 欠费 (overdue) or 快照 (snapshot) hit APIs directly — the CLI supports them natively.
- Delete / release / reboot calls are rejected on the first attempt; they run only after the AI restates
  the command and its impact and you confirm.
- AccessKeys never enter the conversation: configuration happens in your own terminal, the plugin only
  verifies the result.
- The bundled `aliyun-ops` skill teaches the AI how to use all seven tools right after installation.

Seven in-session tools:

| Tool | What you get |
|---|---|
| `aliyun_doctor` | Five-layer environment check: installed -> version -> AI mode -> profile -> live credential probe, each layer prints the exact next command |
| `aliyun_products` | List / search 360+ products (code + official Chinese name); Chinese keywords work |
| `aliyun_search` | Search one product's APIs by keyword — 欠费 hits ReActivateInstances directly |
| `aliyun_params` | Full parameter table of one API: name / type / required / description, plus an official example command |
| `aliyun_run` | Guarded execution of one API call: write operations can be previewed with dryRun; pagination and result filtering supported |
| `aliyun_discover` | Probe which products your account actually uses |
| `aliyun_recommend` | Curated command packs: daily inspection / common maintenance / high-risk |

## 2. Preview

A real session (account details masked):

```text
You: check my aliyun environment
AI:  [aliyun_doctor]
     aliyun doctor — all checks passed
     [PASS] installed: C:\Users\you\aliyun-cli\aliyun.exe
     [PASS] version: CLI 3.6.0 (>= 3.5.0, AI mode available)
     [PASS] ai-mode: AI mode enabled (structured errors, compact help)
     [PASS] profile: profiles configured: default
     [PASS] credential: credentials work, identity: ****

You: any overdue ECS instances that can be reactivated?
AI:  [aliyun_search { product: "ecs", keyword: "欠费" }]
     -> ReActivateInstances  restart an expired or overdue-recycled pay-as-you-go ECS instance
     [aliyun_params] full parameter table -> [aliyun_run] assembles and executes

You: reboot instance i-bp1n0gqol9v
AI:  [aliyun_run RebootInstance --InstanceId i-bp1n0gqol9v]
     ERROR guarded: high-risk API. Restate the command and its impact to the user,
     then re-call with confirm:true.
     -> (you reply "confirmed") -> done
```

## 3. Quick start

### 3.1 Prerequisites

| Dependency | Requirement | Notes |
|---|---|---|
| DSH | desktop profile | where the plugin runs |
| aliyun CLI | >= 3.5.0 | the only underlying dependency; the plugin turns on its AI mode automatically |
| Alibaba Cloud account | one AccessKey pair | configured later in your own terminal, never in the chat |

### 3.2 Install

```bash
dsh plugin --profile desktop add dsh-aliyun-ops
```

If the package name does not resolve right away (npm registry propagation delay), install from GitHub directly:

```bash
dsh plugin --profile desktop add github:wzvx/dsh-aliyun-ops
```

You can also add `"dsh-aliyun-ops": "github:wzvx/dsh-aliyun-ops"` to the profile's `package.json`
dependencies and run `pnpm install`.

### 3.3 First run

1. After installing, say "check my aliyun environment" — `aliyun_doctor` reports layer by layer what is
   missing and what command fixes it.
2. Follow the guidance and finish `aliyun configure` **in your own terminal** (the AccessKey only ever
   appears there).
3. Say "what resources does my account have" — the AI runs `aliyun_discover` + `aliyun_recommend` and
   proposes inspection packs tailored to your footprint.
4. From then on just use natural language: "any overdue instances?", "list snapshots", "set a CPU alarm".

### 3.4 Optional settings (plugin settings panel)

| Field | Default | Description |
|---|---|---|
| `profile` | empty | Default CLI profile (`--profile`) |
| `region` | empty | Default region id (`--region`) |
| `aiMode` | `on` | Injects the AI-mode env var into every call the plugin makes; `off` = 0; `auto` = let the CLI detect |
| `enableAiMode` | `true` | One-time switch of the CLI's own global AI mode; `false` = the plugin never touches your global CLI config |
| `readOnly` | `false` | Allow read APIs only; writes/deletes are rejected with no confirmation escape hatch |
| `timeoutMs` | `30000` | Per-call CLI timeout (5000-300000) |
| `maxOutputChars` | `18000` | Max characters of tool output; excess is truncated with a hint to add filters |
| `extraBlockedVerbs` | empty | Additional high-risk verb prefixes added to the blacklist (e.g. `migrate`) |
| `aliyunPath` | empty | Explicit path to the aliyun executable (auto-resolved and cached by default) |
| `language` | empty | CLI help language (`en` / `zh`) |
| `cacheDir` | empty | API catalog cache directory (default `~/.dsh/plugin-data/aliyun-ops`) |

### 3.5 Verify

Run `aliyun_doctor` once more: five PASS lines means you are ready. Or try "list ECS instances in
cn-hangzhou".

## 4. Design trade-offs

- **The catalog comes from the CLI itself**: when the official side ships a new API you can search it
  immediately; the plugin only parses, caches and renders, so there is no stale hand-kept list.
- **Guardrails live in the plugin**: the CLI will execute anything handed to it, so 20 high-risk verb
  prefixes (both kebab and PascalCase spellings) are rejected on the first call until restated and
  confirmed; set `readOnly` for a stricter policy.
- **AccessKeys never enter the conversation**: `aliyun configure` happens in your terminal and the plugin
  only runs a read-only probe to verify the credentials work — keys never show up in chat history.
- **Two AI-mode switches, two scopes**: `aiMode` governs every call the plugin makes; `enableAiMode`
  governs the one-time enabling of the CLI's global AI mode. Set the latter to `false` and the plugin
  never writes your global CLI configuration.
- **Preview before write**: `dryRun` shows the assembled request without sending it, so you can confirm
  the exact command before anything changes.

## 5. Uninstall & rollback

Uninstall via the profile plugin panel, or:

```bash
dsh plugin --profile desktop remove dsh-aliyun-ops
```

Everything the plugin leaves on your machine:

| Location | Content | To remove it |
|---|---|---|
| `~/.dsh/skills/aliyun-ops/` | the bundled skill (managed marker, owned by this plugin only) | delete the folder |
| `~/.dsh/plugin-data/aliyun-ops/` | API catalog cache | delete it, no side effects |
| `~/.aliyun/ai-mode.json` | the one-time global AI-mode switch | `aliyun configure ai-mode disable` |

AccessKeys were never stored by the plugin (they live in the CLI's own config), so uninstalling involves
no credential cleanup.

## 6. FAQ

**ERROR not-installed, or version too low?**
Ask the AI to run `aliyun_doctor` — it prints the install/upgrade command for your OS; the CLI must be
>= 3.5.0 (the floor for AI mode).

**What does ERROR guarded mean?**
The API hit a high-risk verb (delete / release / reboot, ...). Let the AI restate the command and its
impact, and only after you confirm does it re-call with confirm. Decline and it should offer a read-only
alternative instead.

**Output got truncated?**
Results over `maxOutputChars` are cut with a hint. Ask the AI to add pagination or `--query` filters,
or raise the value in the settings panel.

**Chinese keyword search returns nothing?**
Some products ship English-only API descriptions; retry with an English keyword, and use `aliyun_products`
first if you are unsure of the product code.

**I do not want the plugin touching my global CLI config.**
Set `enableAiMode` to `false` — the plugin then never writes `~/.aliyun/ai-mode.json`; everything else
keeps working.

**`dsh plugin add` fails?**
A fresh npm publish can take a few minutes to propagate through the registry; retry shortly, or use the
GitHub install line in 3.2 directly.

## 7. License

MIT © wzvx

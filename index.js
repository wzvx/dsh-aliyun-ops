/**
 * dsh-aliyun-ops — plugin entry.
 *
 * Registers the four agent tools (aliyun_doctor / aliyun_run /
 * aliyun_discover / aliyun_recommend) built by lib/tools.js, resolves config
 * with clamped defaults, and self-installs the bundled aliyun-ops skill via
 * lib/skill-install.js AFTER registration — a sync failure can never block
 * the tools. Config arrives as the apply() argument.
 *
 * Security stance (v1): the CLI executes anything it is handed, so the
 * plugin owns the guard (lib/guard.js), AccessKeys never enter the chat
 * (doctor only VERIFIES credentials), and configure/utils products are
 * always forbidden.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { buildToolDefs } from './lib/tools.js';
import { runCli } from './lib/cli.js';
import { syncSkill } from './lib/skill-install.js';
import { ensureAiMode } from './lib/ai-mode.js';
import { parseVersion, compareVersions, AI_MODE_MIN_VERSION } from './lib/doctor.js';

// 'tools' only — no 'log' provider exists in the host; logging goes through
// ctx.logger (Cordis built-in) via say() below.
export const inject = ['tools'];

// 宿主按这个导出识别插件（与 cordis.patch.yml 的 id 一致）。
export const name = 'aliyun';

const VERSION = JSON.parse(
  fs.readFileSync(new URL('./package.json', import.meta.url), 'utf8'),
).version;
const SKILL_SRC = fileURLToPath(new URL('./skill/SKILL.md', import.meta.url));

const AI_MODES = ['on', 'off', 'auto'];

function clampInt(v, lo, hi, def) {
  const n = typeof v === 'number' ? v : Number.parseInt(String(v ?? ''), 10);
  if (!Number.isFinite(n)) return def;
  return Math.min(hi, Math.max(lo, Math.round(n)));
}

// Boolean config values that accept the usual string spellings.
// Default semantics differ per flag: readOnly is opt-IN (only true enables),
// enableAiMode is opt-OUT (only false disables) — the plugin owns the CLI
// global AI mode and should not have it taken away by a typo.
function toBool(v, def) {
  if (typeof v === 'boolean') return v;
  if (v === undefined || v === null || v === '') return def;
  const s = String(v).trim().toLowerCase();
  if (s === 'false' || s === 'off' || s === 'no' || s === '0' || s === 'disabled') return false;
  if (s === 'true' || s === 'on' || s === 'yes' || s === '1' || s === 'enabled') return true;
  return def;
}

function normalizeConfig(cfg = {}) {
  const c = cfg ?? {};
  const aiMode = AI_MODES.includes(String(c.aiMode ?? '').trim().toLowerCase())
    ? String(c.aiMode).trim().toLowerCase()
    : 'on';
  const extraBlockedVerbs = Array.isArray(c.extraBlockedVerbs)
    ? c.extraBlockedVerbs.map((x) => String(x ?? '').trim()).filter(Boolean).slice(0, 64)
    : [];
  // opt-OUT flag: only an explicit false keeps the plugin from touching the
  // CLI global AI mode. Anything else (including garbage) leaves it enabled.
  const enableAiMode = toBool(c.enableAiMode, true);
  return {
    profile: typeof c.profile === 'string' ? c.profile.trim() : '',
    region: typeof c.region === 'string' ? c.region.trim() : '',
    aliyunPath: typeof c.aliyunPath === 'string' ? c.aliyunPath.trim() : '',
    aiMode,
    enableAiMode,
    readOnly: c.readOnly === true,
    timeoutMs: clampInt(c.timeoutMs, 5000, 300000, 30000),
    maxOutputChars: clampInt(c.maxOutputChars, 2000, 60000, 18000),
    extraBlockedVerbs,
    language: typeof c.language === 'string' ? c.language.trim() : '',
    skillsDir: typeof c.skillsDir === 'string' && c.skillsDir.trim() ? c.skillsDir.trim() : '',
    cacheDir: typeof c.cacheDir === 'string' && c.cacheDir.trim() ? c.cacheDir.trim() : '',
  };
}

function resolveSkillsDir(cfg) {
  if (cfg.skillsDir) return path.resolve(cfg.skillsDir);
  return path.join(os.homedir(), '.dsh', 'skills');
}

// Catalog cache lives next to the profile's plugin data (same ladder as
// resolveDataDir in dsh-deepwiki): config -> $DSH_PROFILE_DIR -> profile ->
// ~/.dsh/plugin-data.
function resolveCacheDir(cfg) {
  if (cfg.cacheDir) return path.resolve(cfg.cacheDir);
  const profileDir = String(process.env.DSH_PROFILE_DIR ?? '').trim();
  if (profileDir) return path.join(profileDir, 'plugin-data', 'aliyun-ops');
  const profile = String(process.env.DSH_PROFILE ?? '').trim();
  if (profile) return path.join(os.homedir(), '.dsh', 'profiles', profile, 'plugin-data', 'aliyun-ops');
  return path.join(os.homedir(), '.dsh', 'plugin-data', 'aliyun-ops');
}

export function apply(ctx, config = {}) {
  const cfg = normalizeConfig(config);

  // Best-effort logging via the Cordis built-in logger (house pattern): the
  // real ctx Proxy throws on non-injected prop reads, so wrap everything.
  const say = (msg) => {
    try {
      ctx.logger?.info?.(msg);
    } catch {
      /* logging must never break activation */
    }
  };

  // Persistent boot trace: the host logger is not guaranteed to persist on
  // every deployment, so activation appends an audit line an operator can
  // read after a restart. Best-effort, never throws, never blocks.
  const bootLog = (msg) => {
    try {
      const logFile = path.join(os.homedir(), '.dsh', 'plugin-data', 'aliyun-ops', 'activation.log');
      fs.mkdirSync(path.dirname(logFile), { recursive: true });
      fs.appendFileSync(logFile, new Date().toISOString() + ' pid=' + process.pid + ' ' + msg + '\n');
    } catch {
      /* boot trace must never break activation */
    }
  };
  bootLog('apply start (v' + VERSION + ', aiMode=' + cfg.aiMode + ', enableAiMode=' + cfg.enableAiMode + ')');

  // Registration first and synchronous: everything below must not be able to
  // keep the tools from loading. register() returns a disposal callback that
  // MUST be wired into ctx.effect, or the tools leak from the global registry
  // on plugin toggle and the next apply() dies with 'already registered'.
  // Cordis runs the effect callback AT MOUNT and treats its RETURN VALUE as
  // the teardown: the hook must RETURN dispose, never call it here — calling
  // it at mount unregisters the tool the instant it was registered (the exact
  // 2026-12-08 'ok=7/7 but invisible' incident; dsh-panel-plugin-rules #2).
  // Hostile ctx (no effect surface) must still activate: a leaked tool beats
  // a dead entry.
  const runImpl = (argv, opts) => runCli(argv, opts);
  let registered = 0;
  for (const def of buildToolDefs({ cfg, runImpl, cacheDir: resolveCacheDir(cfg) })) {
    let dispose;
    try {
      dispose = ctx.tools.register(def);
      registered += 1;
      bootLog('registered ' + def.name);
    } catch (err) {
      const m = err && err.message ? err.message : String(err);
      bootLog('REJECT ' + def.name + ': ' + m);
      say('aliyun tool ' + def.name + ' not re-registered: ' + m);
      continue;
    }
    try {
      if (typeof ctx.effect === 'function') {
        // The effect callback IS the disposal hook: it must CALL dispose, not
        // return it — returning the function would leave the tool registered
        // when the fiber tears down (plugin toggle off/on).
        ctx.effect(() => (typeof dispose === 'function' ? dispose : undefined), 'aliyun: tool ' + def.name);
      }
    } catch {
      /* effect read or run failed — activation continues */
    }
  }

  bootLog('apply done ok=' + registered + '/7');
  say(`dsh-aliyun-ops ready (aiMode=${cfg.aiMode}, enableAiMode=${cfg.enableAiMode}, readOnly=${cfg.readOnly}, timeout=${cfg.timeoutMs}ms, tools=7)`);

  // Global AI mode bootstrap (detached, best effort, never blocking).
  // The plugin owns the CLI global AI mode: on activation it is switched ON
  // unless the user set enableAiMode:false. Idempotent — show first, enable
  // only when off. Requires CLI >= 3.5.0 (the ai-mode subcommand floor).
  const bootRunImpl = typeof config?.runImpl === 'function' ? config.runImpl : runCli;
  if (cfg.enableAiMode) {
    void (async () => {
      try {
        const v = await bootRunImpl(['version'], { timeoutMs: 10000, aiMode: 'off' });
        if (!v.ok) {
          say('ai-mode: skipped (aliyun CLI not available: ' + (v.error || 'exit ' + v.code) + ')');
          return;
        }
        const ver = parseVersion(v.stdout);
        if (ver && compareVersions(ver, AI_MODE_MIN_VERSION) < 0) {
          say('ai-mode: skipped (CLI ' + ver.join('.') + ' < ' + AI_MODE_MIN_VERSION.join('.') + ')');
          return;
        }
        const res = await ensureAiMode({ runImpl: bootRunImpl, timeoutMs: 20000 });
        say('ai-mode: ' + res.status + (res.configFile ? ' (' + res.configFile + ')' : ''));
      } catch (err) {
        say('ai-mode: failed:' + (err && err.message ? err.message : String(err)));
      }
    })();
  }

  // Skill self-install, detached: syncSkill itself never throws, but the
  // .catch is belt-and-braces so no rejection escapes; tools stay registered
  // either way.
  void syncSkill({
    srcFile: SKILL_SRC,
    dstDir: resolveSkillsDir(cfg),
    version: VERSION,
    log: say,
  })
    .then((result) => {
      say(`dsh-aliyun-ops: skill aliyun-ops ${result}`);
    })
    .catch((err) => {
      say(`dsh-aliyun-ops: skill sync failed: ${err && err.message ? err.message : String(err)}`);
    });
}

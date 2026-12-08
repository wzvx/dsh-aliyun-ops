// lib/cli.js — the only place dsh-aliyun-ops spawns the aliyun CLI.
//
// Design notes:
// - argv is ALWAYS an array spawned without a shell: no string interpolation
//   injection surface. The single shell fallback below exists for Windows
//   npm-shim installs where the resolved entry is a .cmd/.bat (Node refuses to
//   spawn those without a shell since the CVE-2024 fix) — inputs are already
//   validated by lib/guard.js and quoting follows the cmd.exe /s /c contract.
// - AI mode is injected as ALIBABA_CLOUD_CLI_AI_MODE per
//   https://help.aliyun.com/zh/cli/ai-mode (CLI >= 3.5.0): 'on' -> '1',
//   'off' -> '0', 'auto' -> untouched (CLI's own agent-environment detection).
// - Path resolution: explicit config aliyunPath / env ALIYUN_CLI_PATH wins;
//   otherwise where.exe/which (preferring a .exe hit over .cmd shims), cached
//   for the process lifetime. Tests inject cliResolver / spawnImpl.

import { spawn, spawnSync } from 'node:child_process';

export const DEFAULT_TIMEOUT_MS = 30000;
export const DEFAULT_MAX_OUTPUT_CHARS = 200000;
const KILL_GRACE_MS = 2000;

let cachedAutoPath = null;

export function clearCliPathCache() {
  cachedAutoPath = null;
}

const isWindows = () => process.platform === 'win32';

function pickCliLine(text) {
  const lines = String(text || '').split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
  if (lines.length === 0) return null;
  return lines.find((l) => /\.exe$/i.test(l)) || lines[0];
}

export function resolveCliPath({ aliyunPath = '', env = process.env } = {}) {
  const explicit = String(aliyunPath ?? '').trim() || String(env?.ALIYUN_CLI_PATH ?? '').trim();
  if (explicit) return { path: explicit, source: 'explicit' };
  if (cachedAutoPath) return { path: cachedAutoPath, source: 'cache' };
  let res;
  try {
    res = isWindows()
      ? spawnSync('where.exe', ['aliyun'], { encoding: 'utf8', windowsHide: true })
      : spawnSync('which', ['aliyun'], { encoding: 'utf8' });
  } catch {
    return null;
  }
  if (!res || res.error || res.status !== 0) return null;
  const found = pickCliLine(res.stdout);
  if (!found) return null;
  cachedAutoPath = found;
  return { path: found, source: 'auto' };
}

// cmd.exe /s /c quoting: bare when clearly safe, else quoted with doubled
// quotes (the only escaping cmd.exe honours inside quoted strings). Guard
// already rejects control characters, so this covers the realistic space.
function cmdQuote(token) {
  const s = String(token);
  return /^[\w.:\\/=,@+%$()\[\]{}'^~-]+$/.test(s) ? s : '"' + s.replace(/"/g, '""') + '"';
}

function resultFields(extra = {}) {
  return {
    ok: false,
    code: null,
    stdout: '',
    stderr: '',
    timedOut: false,
    truncated: false,
    error: null,
    command: '',
    ...extra,
  };
}

export function runCli(argv, opts = {}) {
  const {
    aliyunPath = '',
    aiMode = 'on',
    timeoutMs = DEFAULT_TIMEOUT_MS,
    maxOutputChars = DEFAULT_MAX_OUTPUT_CHARS,
    extraEnv = null,
    spawnImpl = null,
    cliResolver = resolveCliPath,
  } = opts;

  const list = Array.isArray(argv) ? argv.map(String) : null;
  if (!list || list.length === 0 || list.some((a) => /[\x00-\x1f\x7f]/.test(a))) {
    return Promise.resolve(resultFields({ error: 'bad-args' }));
  }

  const resolved = typeof cliResolver === 'function' ? cliResolver({ aliyunPath, env: process.env }) : null;
  if (!resolved || !resolved.path) {
    return Promise.resolve(resultFields({ error: 'not-installed', command: list.join(' ') }));
  }

  const display = [resolved.path, ...list].join(' ');
  const env = { ...process.env };
  if (aiMode === 'on') env.ALIBABA_CLOUD_CLI_AI_MODE = '1';
  else if (aiMode === 'off') env.ALIBABA_CLOUD_CLI_AI_MODE = '0';
  if (extraEnv && typeof extraEnv === 'object') Object.assign(env, extraEnv);

  return new Promise((resolve) => {
    const doSpawn = spawnImpl || ((cmd, args, o) => spawn(cmd, args, o));
    let child = null;
    let timer = null;
    let killTimer = null;
    let stdout = '';
    let stderr = '';
    let truncated = false;
    let timedOut = false;
    let fallbackTried = false;
    let finished = false;

    const clearTimers = () => {
      if (timer) clearTimeout(timer);
      if (killTimer) clearTimeout(killTimer);
    };

    const finish = (fields) => {
      if (finished) return;
      finished = true;
      clearTimers();
      resolve(resultFields({ command: display, stdout, stderr, truncated, timedOut, ...fields }));
    };

    const attach = (c) => {
      c.stdout?.on?.('data', (d) => {
        const buf = String(d);
        const room = maxOutputChars - stdout.length;
        if (room <= 0) {
          truncated = true;
          return;
        }
        if (buf.length > room) truncated = true;
        stdout += buf.slice(0, room);
      });
      c.stderr?.on?.('data', (d) => {
        const buf = String(d);
        if (stderr.length >= maxOutputChars) return;
        stderr += buf.slice(0, maxOutputChars - stderr.length);
      });
      c.on('error', (err) => {
        const codeStr = String(err?.code ?? err?.message ?? err);
        if (shouldCmdFallback(err)) {
          try {
            spawnViaCmd();
            return;
          } catch (fallbackErr) {
            finish({ ok: false, code: null, error: 'spawn-failed', stderr: String(fallbackErr?.message || fallbackErr) });
            return;
          }
        }
        finish({
          ok: false,
          code: null,
          error: codeStr.includes('ENOENT') ? 'not-installed' : 'spawn-failed',
          stderr: stderr || String(err?.message || err),
        });
      });
      c.on('close', (code) => {
        finish({ ok: !timedOut && code === 0, code: typeof code === 'number' ? code : null });
      });
    };

    // Node >= 20.12.2 / 22 / 24 refuse to spawn .cmd/.bat shims WITHOUT a
    // shell and throw EINVAL SYNCHRONOUSLY (CVE-2024-27980 hardening) — no
    // 'error' event fires. The cmd.exe /s /c fallback must therefore live in
    // the synchronous catch too; the async 'error' path in attach() keeps
    // covering older runtimes that emit EINVAL instead of throwing.
    const shouldCmdFallback = (err) =>
      !fallbackTried && isWindows() && /\.(cmd|bat)$/i.test(resolved.path) &&
      String(err?.code ?? err?.message ?? err).includes('EINVAL');

    const spawnViaCmd = () => {
      fallbackTried = true;
      const wrapped = [resolved.path, ...list].map(cmdQuote).join(' ');
      const next = doSpawn(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', wrapped], {
        env,
        windowsHide: true,
        windowsVerbatimArguments: true,
      });
      child = next;
      attach(next);
    };

    try {
      child = doSpawn(resolved.path, list, { env, windowsHide: true });
    } catch (err) {
      if (shouldCmdFallback(err)) {
        try {
          spawnViaCmd();
          return;
        } catch (fallbackErr) {
          finish({ ok: false, code: null, error: 'spawn-failed', stderr: String(fallbackErr?.message || fallbackErr) });
          return;
        }
      }
      finish({ ok: false, code: null, error: 'spawn-failed', stderr: String(err?.message || err) });
      return;
    }
    attach(child);

    timer = setTimeout(() => {
      timedOut = true;
      try { child.kill('SIGTERM'); } catch { /* already dead */ }
      killTimer = setTimeout(() => {
        try { child.kill('SIGKILL'); } catch { /* already dead */ }
      }, KILL_GRACE_MS);
    }, Math.max(1, timeoutMs));
  });
}

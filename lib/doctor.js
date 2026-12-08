// lib/doctor.js — aliyun_doctor checks, layered per plan:
//   installed -> version (>= 3.5.0 AI-mode floor) -> ai-mode -> profile -> credential
// Every layer returns { id, status: 'pass'|'warn'|'fail', detail, next } where
// next is the concrete command the agent should surface. All execution goes
// through runCli (spawnImpl-injectable), so tests never touch a real CLI.
// AccessKeys are NEVER collected here: profile setup is delegated to the
// user's own terminal (aliyun configure) and only the RESULT is verified.

import { runCli } from './cli.js';
import { ensureAiMode } from './ai-mode.js';

export const AI_MODE_MIN_VERSION = [3, 5, 0];

const INSTALL_HINTS = {
  win32: 'winget install AlibabaCloud.AliyunCLI   (or: https://help.aliyun.com/zh/cli/install-cli)',
  darwin: 'brew install aliyun-cli   (or: https://help.aliyun.com/zh/cli/install-cli)',
  linux: 'curl -fsSL https://aliyuncli.alicdn.com/install.sh | bash   (or see https://help.aliyun.com/zh/cli/install-cli)',
};

export function parseVersion(text) {
  const m = /(\d+)\.(\d+)\.(\d+)/.exec(String(text ?? ''));
  if (!m) return null;
  return [Number(m[1]), Number(m[2]), Number(m[3])];
}

export function compareVersions(a, b) {
  for (let i = 0; i < 3; i++) {
    if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) - (b[i] ?? 0);
  }
  return 0;
}

function layer(id, status, detail, next) {
  return { id, status, detail, next: next || '' };
}

async function probe(runner, argv, opts) {
  const r = await runner(argv, opts);
  return {
    ok: r.ok && !r.timedOut,
    code: r.code,
    stdout: String(r.stdout ?? ''),
    stderr: String(r.stderr ?? ''),
    error: r.error ?? null,
    timedOut: !!r.timedOut,
    command: r.command,
  };
}

// 'aliyun version' prints e.g. "Aliyun CLI Version: 3.5.2" (older builds:
// bare "3.5.2"). parseVersion tolerates both; missing CLI surfaces as
// error 'not-installed' (ENOENT) or resolver null.
export async function runDoctor(opts = {}) {
  const {
    profile = '',
    aiMode = 'on',
    enableAiMode = true,
    runImpl = runCli,
    cliOpts = {},
  } = opts;

  const checks = [];
  const baseArgs = [];
  if (profile) baseArgs.push('--profile', profile);
  const shared = { ...cliOpts, aiMode: 'off' }; // doctor probes want human-readable output

  // 1. installed + 2. version — one probe
  const vRes = await probe(runImpl, ['version', ...baseArgs], shared);
  if (!vRes.ok && (vRes.error === 'not-installed' || /not-installed|ENOENT/i.test(vRes.stderr))) {
    checks.push(layer('installed', 'fail', 'aliyun CLI was not found on PATH', INSTALL_HINTS[process.platform] || INSTALL_HINTS.linux));
    return { checks, ok: false, summary: 'aliyun CLI is not installed' };
  }
  checks.push(layer('installed', 'pass', (vRes.command || 'aliyun version').trim()));
  const ver = parseVersion(vRes.stdout);
  if (!ver) {
    checks.push(layer('version', 'warn', 'could not parse version output', 'aliyun --version'));
    return { checks, ok: false, summary: 'aliyun CLI found but version could not be parsed' };
  }
  const verStr = ver.join('.');
  if (compareVersions(ver, AI_MODE_MIN_VERSION) < 0) {
    checks.push(layer('version', 'warn', 'CLI ' + verStr + ' < 3.5.0: AI mode unavailable, upgrade recommended', 'aliyun upgrade  (or reinstall, see install docs)'));
  } else {
    checks.push(layer('version', 'pass', 'CLI ' + verStr + ' (>= 3.5.0, AI mode available)'));
  }

  // 3. ai-mode — the plugin OWNS the CLI global AI mode: when enableAiMode is
  // on (default) a disabled AI mode is switched back ON here (self-healing).
  if (enableAiMode) {
    const res = await ensureAiMode({ runImpl, timeoutMs: 20000 });
    if (res.status === 'already-on') {
      checks.push(layer('ai-mode', 'pass', 'AI mode enabled (structured errors, compact help)'));
    } else if (res.status === 'enabled') {
      checks.push(layer('ai-mode', 'pass', 'AI mode was off — the plugin enabled it now (global AI mode is on)'));
    } else if (res.status === 'unknown') {
      checks.push(layer('ai-mode', 'warn', 'ai-mode show returned no readable "enabled" field', 'aliyun configure ai-mode show'));
    } else {
      checks.push(layer('ai-mode', 'warn', 'could not enable AI mode (' + String(res.status).replace(/^failed:/, '') + ')', 'aliyun configure ai-mode enable'));
    }
  } else {
    const aiRes = await probe(runImpl, ['configure', 'ai-mode', 'show', ...baseArgs], shared);
    if (!aiRes.ok) {
      checks.push(layer('ai-mode', 'warn', 'ai-mode state unreadable (' + (aiRes.error || 'exit ' + aiRes.code) + ')', 'aliyun configure ai-mode show'));
    } else {
      let enabled = null;
      try { enabled = JSON.parse(aiRes.stdout)?.enabled ?? null; } catch { /* non-JSON output */ }
      if (enabled === true) {
        checks.push(layer('ai-mode', 'pass', 'AI mode enabled (structured errors, compact help)'));
      } else if (enabled === false) {
        checks.push(layer('ai-mode', 'warn', 'AI mode disabled: agent-friendly output off (enableAiMode is off)', 'aliyun configure ai-mode enable'));
      } else {
        checks.push(layer('ai-mode', 'warn', 'ai-mode show returned no "enabled" field', 'aliyun configure ai-mode show'));
      }
    }
  }

  // 4. profile (configured?) — read-only list. The list command itself may
  // fail (some versions exit non-zero with no profiles); both branches parse
  // stdout for profile names first, since "command ran but listed nothing"
  // means credentials are missing (fail), while truly unreadable state is a
  // warn.
  // CLI 3.6.0 prints a TABLE:
  //   Profile   | Credential         | Valid   | Region     | Language
  //   --------- | ------------------ | ------- | ---------- | --------
  //   default * | AK:***J6Q          | Valid   | me-east-1  | zh
  // The header row and the dashes separator must NOT be read as profile
  // names (v0.2.0 reported 'profiles configured: Profile, ---------').
  const parseProfiles = (out) => {
    const lines = String(out ?? '').split(/\r?\n/);
    const names = [];
    for (let i = 0; i < lines.length; i++) {
      const m = /^\s*([A-Za-z0-9._-]+)\s*\|/.exec(lines[i]);
      if (!m) continue;
      const name = m[1];
      if (/^-+$/.test(name)) continue;                 // separator row
      const next = (lines[i + 1] ?? '').trim();
      if (/^-{3,}/.test(next)) continue;               // header row
      if (!names.includes(name)) names.push(name);
    }
    return names;
  };
  const profRes = await probe(runImpl, ['configure', 'list', ...baseArgs], shared);
  if (!profRes.ok && !profRes.stdout.trim()) {
    checks.push(layer('profile', 'warn', 'could not list profiles', 'aliyun configure list  (in YOUR terminal)'));
  } else {
    const names = parseProfiles(profRes.stdout);
    const hasDefault = /\bdefault\b/i.test(profRes.stdout) || names.includes('default');
    if (profile) {
      checks.push(layer('profile', names.length ? 'pass' : 'warn', 'profile "' + profile + '" ' + (names.length ? 'found among: ' + names.join(', ') : 'not visible in configure list'), names.length ? '' : 'aliyun configure  (in YOUR terminal)'));
    } else if (hasDefault || names.length > 0) {
      checks.push(layer('profile', 'pass', 'profiles configured: ' + (names.join(', ') || 'default')));
    } else {
      checks.push(layer('profile', 'fail', 'no profiles configured — credentials missing', 'aliyun configure  (run in YOUR terminal; never paste AccessKeys into this chat)'));
    }
  }

  // 5. credential — real read-only API call. NOTE: no --output flag:
  // CLI 3.6.0 rejects '--output json' (needs cols=), and its default output
  // is already JSON.
  const credRes = await probe(runImpl, ['sts', 'GetCallerIdentity', ...baseArgs], cliOpts);
  if (credRes.ok) {
    let account = '';
    try { account = String(JSON.parse(credRes.stdout)?.Arn ?? '').match(/::(\d+):/)?.[1] ?? ''; } catch { /* keep empty */ }
    checks.push(layer('credential', 'pass', account ? 'credentials work, identity: ' + account : 'credentials work (read-only probe succeeded)'));
  } else if (credRes.timedOut || credRes.error === 'timeout') {
    checks.push(layer('credential', 'warn', 'credential probe timed out (network?)', 'check network / proxy, then retry'));
  } else {
    const msg = (credRes.stderr || credRes.stdout || '').slice(0, 300).replace(/\s+/g, ' ').trim();
    const invalid = /InvalidAccessKeyId|SignatureDoesNotMatch|InvalidCredential|Unauthorized|Forbidden/i.test(msg);
    checks.push(layer('credential', invalid ? 'fail' : 'warn', invalid ? 'credentials rejected: ' + (msg || 'auth error') : 'credential probe failed: ' + (msg || 'exit ' + credRes.code), invalid ? 'aliyun configure  (in YOUR terminal) to refresh the AccessKey' : 'aliyun sts get-caller-identity  (verify manually)'));
  }

  const failed = checks.filter((c) => c.status === 'fail').length;
  const warned = checks.filter((c) => c.status === 'warn').length;
  const summary = failed
    ? failed + ' check(s) failed, ' + warned + ' warning(s)'
    : warned
      ? 'all critical checks passed, ' + warned + ' warning(s)'
      : 'all checks passed';
  return { checks, ok: failed === 0, summary };
}

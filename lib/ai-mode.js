// lib/ai-mode.js — switch the aliyun CLI GLOBAL AI mode on, safely and idempotently.
//
// Verified on aliyun CLI 3.6.0:
//   aliyun configure ai-mode show    -> JSON { enabled, effective_user_agent, request_user_agent_suffix, config_file }
//   aliyun configure ai-mode enable  -> writes ~/.aliyun/ai-mode.json = {"enabled":true}, no stdout, exit 0, idempotent
// The ai-mode file is GLOBAL: it is NOT per profile (verified with --profile default).
// This module NEVER calls 'configure get': that command prints the plaintext
// access_key_secret, which must never reach the conversation.
//
// Nothing here throws. Every failure comes back as { status: 'failed:<msg>' }.

// Parse the JSON printed by 'configure ai-mode show'.
// enabled === null means 'unreadable' — we never guess.
export function parseAiModeShow(stdout) {
  const text = String(stdout ?? '').trim();
  const empty = { enabled: null, configFile: '' };
  if (!text) return empty;
  let obj = null;
  try {
    obj = JSON.parse(text);
  } catch {
    return empty;
  }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return empty;
  const enabled = typeof obj.enabled === 'boolean' ? obj.enabled : null;
  const configFile = String(obj.config_file ?? obj.configFile ?? '');
  return { enabled, configFile };
}

// Turn the global AI mode on unless it is already on.
// Returns { status, enabled, configFile } with status:
//   'already-on' | 'enabled' | 'unknown' | 'failed:<msg>'
export async function ensureAiMode({ runImpl, timeoutMs = 15000 } = {}) {
  if (typeof runImpl !== 'function') return { status: 'failed:no-runner', enabled: null, configFile: '' };
  const opts = { timeoutMs, aiMode: 'off' };
  const failed = (msg) => ({ status: 'failed:' + msg, enabled: null, configFile: '' });
  try {
    const show = await runImpl(['configure', 'ai-mode', 'show'], opts);
    if (show && show.error === 'not-installed') return failed('not-installed');
    if (!show || !show.ok) return failed(String((show && (show.error || show.stderr)) || 'show failed').slice(0, 200));
    const before = parseAiModeShow(show.stdout);
    if (before.enabled === true) return { status: 'already-on', enabled: true, configFile: before.configFile };
    if (before.enabled === null) return { status: 'unknown', enabled: null, configFile: before.configFile };
    // It is OFF: switch it on, then verify.
    const en = await runImpl(['configure', 'ai-mode', 'enable'], opts);
    if (en && en.error === 'not-installed') return failed('not-installed');
    if (!en || !en.ok) return failed(String((en && (en.error || en.stderr)) || 'enable failed').slice(0, 200));
    const after = await runImpl(['configure', 'ai-mode', 'show'], opts);
    const now = parseAiModeShow(after && after.stdout);
    if (now.enabled === true) return { status: 'enabled', enabled: true, configFile: now.configFile || before.configFile };
    return failed('enable-did-not-take-effect');
  } catch (err) {
    return failed(err && err.message ? err.message : String(err));
  }
}
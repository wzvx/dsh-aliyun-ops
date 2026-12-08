// lib/guard.js — the command safety gate for aliyun_run.
//
// The aliyun CLI executes anything it is handed; the plugin owns the safety
// layer. Rules (v2.0):
//   - products 'configure' / 'utils' / 'config' are always rejected:
//     configure can rewrite credentials on disk, utils starts local services
//     (mcp-proxy). AccessKeys must never travel through the conversation.
//   - verbs whose normalized form starts with a DESTRUCTIVE prefix need
//     confirm:true at the tool layer. Normalization is case/underscore
//     insensitive AND ignores case boundaries, so BOTH the CLI's PascalCase
//     API names (DeleteInstance) and the kebab form (delete-instance) are
//     caught — v1 only matched kebab and would have missed PascalCase.
//   - readOnly mode allows only verbs with a read prefix; everything else —
//     including guarded verbs — is rejected with NO confirm escape.
//   - product/verb/args are strictly charset- and length-checked before any
//     process is spawned; control characters are rejected outright.

export const FORBIDDEN_PRODUCTS = ['configure', 'utils', 'config', 'extension', 'auto-completion'];

export const DESTRUCTIVE_PREFIXES = [
  'delete', 'remove', 'release', 'drop', 'terminate', 'reset', 'rebuild',
  'replace', 'resize', 'revoke', 'detach', 'disable', 'withdraw', 'destroy',
  'recycle', 'rollback', 'shrink', 'purge', 'clear', 'cancel', 'rm', 'mv',
  'deactivate', 'offline', 'unsubscribe', 'close',
];

export const READ_PREFIXES = [
  'describe', 'list', 'get', 'query', 'check', 'search', 'stat', 'count',
  'find', 'sum', 'ls', 'head', 'tail', 'du', 'probe', 'inspect', 'batchget',
];

const PRODUCT_RE = /^[a-z0-9][a-z0-9._-]*$/i;
const VERB_RE = /^[a-z0-9][a-z0-9._-]*$/i;
const MAX_ARG_LEN = 512;
const MAX_ARGS_CHARS = 8192;

/**
 * Normalize a CLI verb for comparison: lowercase, drop separators.
 * 'DescribeInstances' -> 'describeinstances'
 * 'delete-instance'    -> 'deleteinstance'
 */
export function normalizeVerb(verb) {
  return String(verb ?? '').trim().toLowerCase().replace(/[_.\s-]/g, '');
}

/** Human-facing form: keeps the CLI's own spelling, lowercased + kebab. */
export function kebabVerb(verb) {
  return String(verb ?? '').trim().toLowerCase().replace(/_/g, '-');
}

function isReadVerb(norm) {
  return READ_PREFIXES.some((p) => norm.startsWith(p));
}

function isDestructiveVerb(norm, extraBlocked) {
  return [...DESTRUCTIVE_PREFIXES, ...extraBlocked].some((p) => norm.startsWith(normalizeVerb(p)));
}

/**
 * @returns {{allowed:true, kind:'read'|'write', verb:string, normalized:string}
 *   | {allowed:false, code:'forbidden'|'guarded'|'bad-args', reason:string,
 *      verb?:string, confirmable?:boolean}}
 */
export function inspectCommand({ product, verb, args = null, readOnly = false, extraBlockedVerbs = [] } = {}) {
  const prod = String(product ?? '').trim().toLowerCase();
  if (!prod || prod.length > 40 || !PRODUCT_RE.test(prod)) {
    return { allowed: false, code: 'bad-args', reason: 'product must match [a-z0-9._-] and be <= 40 chars' };
  }
  if (FORBIDDEN_PRODUCTS.includes(prod)) {
    return { allowed: false, code: 'forbidden', reason: 'product "' + prod + '" can rewrite local CLI configuration or start services; use aliyun_doctor guidance instead' };
  }

  const raw = String(verb ?? '').trim();
  if (!raw || raw.length > 64 || !VERB_RE.test(raw)) {
    return { allowed: false, code: 'bad-args', reason: 'verb must match [a-z0-9._-] and be <= 64 chars' };
  }
  const norm = normalizeVerb(raw);

  if (Array.isArray(args)) {
    let total = 0;
    for (const a of args) {
      if (typeof a !== 'string' && typeof a !== 'number' && typeof a !== 'boolean') {
        return { allowed: false, code: 'bad-args', reason: 'args must be strings, numbers or booleans' };
      }
      const s = String(a);
      if (s.length > MAX_ARG_LEN) {
        return { allowed: false, code: 'bad-args', reason: 'single arg exceeds ' + MAX_ARG_LEN + ' chars' };
      }
      if (/[\x00-\x1f\x7f]/.test(s)) {
        return { allowed: false, code: 'bad-args', reason: 'args must not contain control characters' };
      }
      total += s.length;
      if (total > MAX_ARGS_CHARS) {
        return { allowed: false, code: 'bad-args', reason: 'args exceed ' + MAX_ARGS_CHARS + ' chars total' };
      }
    }
  }

  const extra = (extraBlockedVerbs ?? []).map((x) => String(x ?? '').trim()).filter(Boolean);
  if (isDestructiveVerb(norm, extra)) {
    if (readOnly) {
      return { allowed: false, verb: raw, code: 'guarded', reason: 'verb "' + raw + '" is destructive and readOnly mode has no confirm escape' };
    }
    // verb is included so the tool layer can rebuild argv after confirm:true.
    return { allowed: false, verb: raw, code: 'guarded', reason: 'verb "' + raw + '" is destructive', confirmable: true };
  }

  const kind = isReadVerb(norm) ? 'read' : 'write';
  if (readOnly && kind !== 'read') {
    return { allowed: false, verb: raw, code: 'guarded', reason: 'readOnly mode only allows read verbs, got "' + raw + '"' };
  }
  return { allowed: true, kind, verb: raw, normalized: norm };
}

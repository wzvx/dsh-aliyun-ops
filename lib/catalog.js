// lib/catalog.js — access to the aliyun CLI's OWN API catalog.
//
// The CLI 3.5+ ships machine-readable help (verified on 3.6.0):
//   aliyun --help-all --cli-output json
//     -> { products:[{code,name,commandStyles}], coreCommands, utilities, globalFlags }
//   aliyun <product> --help-all --cli-output json
//     -> { apis:[{name,description}], endpoints, result:{shown,total,truncated} }
//   aliyun <product> --help-search <kw> --cli-output json
//     -> { apis:[{name,description}] }   (keyword may be CHINESE)
//   aliyun <product> <Api> --help --cli-output json
//     -> { api:{name,...}, parameterSets:{camel:[{name,type,required,help,example}]},
//          examples:{camel:'aliyun ...'} }
//
// This module is the replacement for the hand-written recipe catalog: the CLI
// is the source of truth, we only cache and shape it. Older CLIs without
// --cli-output json fall back to parsing the plain-text help sections
// ("Available API List:" / "Parameters:").
//
// All execution goes through runImpl(argv, opts) so tests stay offline.

import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';

export const DEFAULT_TTL_MS = 30 * 60 * 1000;

// ---- in-memory cache ------------------------------------------------------
const memCache = new Map(); // key -> { at, value }

export function clearCatalogCache() {
  memCache.clear();
}

function memGet(key) {
  const hit = memCache.get(key);
  if (!hit) return undefined;
  if (Date.now() - hit.at > DEFAULT_TTL_MS) {
    memCache.delete(key);
    return undefined;
  }
  return hit.value;
}

function memSet(key, value) {
  memCache.set(key, { at: Date.now(), value });
  if (memCache.size > 200) {
    const oldest = memCache.keys().next().value;
    memCache.delete(oldest);
  }
  return value;
}

// ---- disk cache -----------------------------------------------------------
export function resolveCacheDir(configured) {
  if (configured && String(configured).trim()) return path.resolve(String(configured).trim());
  const profileDir = String(process.env.DSH_PROFILE_DIR ?? '').trim();
  if (profileDir) return path.join(profileDir, 'plugin-data', 'aliyun-ops');
  const profile = String(process.env.DSH_PROFILE ?? '').trim();
  if (profile) return path.join(os.homedir(), '.dsh', 'profiles', profile, 'plugin-data', 'aliyun-ops');
  return path.join(os.homedir(), '.dsh', 'plugin-data', 'aliyun-ops');
}

function cacheFileName(key) {
  const safe = String(key).replace(/[^a-zA-Z0-9._-]+/g, '_').slice(0, 120);
  return safe + '.json';
}

async function diskRead(dir, key) {
  try {
    const raw = await fs.readFile(path.join(dir, 'catalog', cacheFileName(key)), 'utf8');
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return undefined;
    if (Date.now() - Number(parsed.at ?? 0) > DEFAULT_TTL_MS) return undefined;
    return parsed.value;
  } catch {
    return undefined;
  }
}

async function diskWrite(dir, key, value) {
  const target = path.join(dir, 'catalog', cacheFileName(key));
  const tmp = target + '.' + process.pid + '.tmp';
  try {
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(tmp, JSON.stringify({ at: Date.now(), value }), 'utf8');
    await fs.rename(tmp, target); // atomic on the same volume
  } catch {
    try { await fs.unlink(tmp); } catch { /* ignore */ }
  }
}

// ---- CLI plumbing ---------------------------------------------------------
const HELP_JSON_FLAG = ['--cli-output', 'json'];

async function runJson(runImpl, argv, cliOpts) {
  const r = await runImpl([...argv, ...HELP_JSON_FLAG], { ...cliOpts, timeoutMs: cliOpts.timeoutMs ?? 30000 });
  const stdout = String(r.stdout ?? '');
  if (r.ok && stdout.trim().startsWith('{')) {
    try { return { json: JSON.parse(stdout), text: stdout, raw: r }; } catch { /* fall through */ }
  }
  return { json: null, text: stdout, raw: r };
}

// ---- text fallbacks (CLI without --cli-output json) -----------------------
export function parseApiListText(text) {
  const apis = [];
  const seen = new Set();
  const lines = String(text ?? '').split(/\r?\n/);
  let inSection = false;
  for (const line of lines) {
    if (/^\s*Available API List\s*:/i.test(line)) { inSection = true; continue; }
    if (inSection) {
      if (/^\s*$/.test(line)) { if (apis.length) break; continue; }
      const m = /^\s{2,}([A-Za-z][A-Za-z0-9]*)\s*(.*)$/.exec(line);
      if (m) {
        if (!seen.has(m[1])) { seen.add(m[1]); apis.push({ name: m[1], description: m[2].trim() }); }
        continue;
      }
      if (/^\S/.test(line)) break; // next section header
    }
  }
  return apis;
}

export function parseParamsText(text) {
  const params = [];
  const lines = String(text ?? '').split(/\r?\n/);
  let inSection = false;
  for (const line of lines) {
    if (/^\s*Parameters\s*:/i.test(line)) { inSection = true; continue; }
    if (inSection) {
      if (/^\s*$/.test(line)) continue;
      const m = /^\s{2,}(--[A-Za-z0-9.\-]+)\s+(\S+)\s+(Required|Optional)\s*$/i.exec(line);
      if (m) {
        params.push({ name: m[1].replace(/^--/, ''), type: m[2], required: /^required$/i.test(m[3]), help: '' });
        continue;
      }
      if (/^\S/.test(line)) break;
    }
  }
  return params;
}

// ---- public API -----------------------------------------------------------
/** All products the CLI knows: [{code, name, commandStyles}] */
export async function getAllProducts({ runImpl, cliOpts = {}, cacheDir = '' } = {}) {
  const key = 'all-products';
  const hit = memGet(key) ?? (cacheDir ? await diskRead(cacheDir, key) : undefined);
  if (hit) return memSet(key, hit);

  const { json, text } = await runJson(runImpl, ['--help-all'], cliOpts);
  let products = [];
  if (json && Array.isArray(json.products)) {
    products = json.products
      .filter((p) => p && typeof p.code === 'string' && p.code)
      .map((p) => ({ code: p.code, name: String(p.name ?? ''), commandStyles: p.commandStyles ?? [] }));
  } else {
    // text fallback: "  <code>   <name>" pairs under a products section
    const seen = new Set();
    for (const line of String(text).split(/\r?\n/)) {
      const m = /^\s{2,}([a-z][a-z0-9-]{1,40})\s{2,}(\S.*)$/.exec(line);
      if (m && !seen.has(m[1])) { seen.add(m[1]); products.push({ code: m[1], name: m[2].trim(), commandStyles: [] }); }
    }
  }
  const value = { products, count: products.length };
  memSet(key, value);
  if (cacheDir) await diskWrite(cacheDir, key, value);
  return value;
}

/** One product's APIs. keyword filters inside the product (may be Chinese). */
export async function getProductApis({ product, keyword = '', runImpl, cliOpts = {}, cacheDir = '' } = {}) {
  const prod = String(product ?? '').trim();
  if (!prod) return { apis: [], count: 0, keyword: '' };
  const kw = String(keyword ?? '').trim();
  const key = 'apis:' + prod + (kw ? ':' + kw : '');

  const hit = memGet(key) ?? (cacheDir ? await diskRead(cacheDir, key) : undefined);
  if (hit) return memSet(key, hit);

  const argv = kw ? [prod, '--help-search', kw] : [prod, '--help-all'];
  const { json, text } = await runJson(runImpl, argv, cliOpts);
  let apis = [];
  if (json && Array.isArray(json.apis)) {
    apis = json.apis
      .filter((a) => a && typeof a.name === 'string' && a.name)
      .map((a) => ({ name: a.name, description: String(a.description ?? '') }));
  } else {
    apis = parseApiListText(text);
  }
  const value = { apis, count: apis.length, keyword: kw, product: prod };
  memSet(key, value);
  if (cacheDir) await diskWrite(cacheDir, key, value);
  return value;
}

/** Parameters of one API: [{name, type, required, help, example}] + official example command. */
export async function getApiParams({ product, api, runImpl, cliOpts = {}, cacheDir = '' } = {}) {
  const prod = String(product ?? '').trim();
  const apiName = String(api ?? '').trim();
  if (!prod || !apiName) return { params: [], example: '', product: prod, api: apiName };
  const key = 'params:' + prod + ':' + apiName;

  const hit = memGet(key) ?? (cacheDir ? await diskRead(cacheDir, key) : undefined);
  if (hit) return memSet(key, hit);

  const { json, text } = await runJson(runImpl, [prod, apiName, '--help'], cliOpts);
  let params = [];
  let example = '';
  if (json) {
    const set = json.parameterSets?.camel ?? json.parameterSets?.default ?? json.parameterSets?.snake;
    if (Array.isArray(set)) {
      params = set.map((p) => ({
        name: String(p.name ?? ''),
        type: String(p.type ?? ''),
        required: p.required === true,
        help: String(p.help ?? ''),
        example: String(p.example ?? ''),
      }));
    }
    example = String(json.examples?.camel ?? json.examples?.snake ?? '');
  } else {
    params = parseParamsText(text);
  }
  const value = { params, example, product: prod, api: apiName };
  memSet(key, value);
  if (cacheDir) await diskWrite(cacheDir, key, value);
  return value;
}

/** Global flags the CLI understands (--region, --pager, --cli-query, --yes...). */
export async function getGlobalFlags({ runImpl, cliOpts = {}, cacheDir = '' } = {}) {
  const key = 'global-flags';
  const hit = memGet(key) ?? (cacheDir ? await diskRead(cacheDir, key) : undefined);
  if (hit) return memSet(key, hit);

  const { json } = await runJson(runImpl, ['--help-all'], cliOpts);
  const flags = Array.isArray(json?.globalFlags)
    ? json.globalFlags.map((f) => ({
        name: String(f.name ?? ''),
        description: String(f.description ?? ''),
        category: String(f.category ?? ''),
      }))
    : [];
  const value = { flags };
  memSet(key, value);
  if (cacheDir) await diskWrite(cacheDir, key, value);
  return value;
}

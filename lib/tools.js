// lib/tools.js — the six agent-facing tool definitions for dsh-aliyun-ops.
//
// v2.0 (2026-12-08): the source of truth for available commands is the aliyun
// CLI's OWN catalog (lib/catalog.js), not a hand-written recipe list:
//   aliyun_products  list/search all products (363+ on CLI 3.6.0)
//   aliyun_search    search a product's APIs (keyword may be Chinese)
//   aliyun_params    full parameter table of one API
//   aliyun_run       execute one API call (guarded)
//   aliyun_discover  probe which products this account uses
//   aliyun_recommend curated shortcuts (subset) + pointer to aliyun_search
//
// Stable error prefixes the agent can branch on:
//   ERROR not-installed | guarded | forbidden | timeout | cli-error |
//   bad-args | bad-product | no-result | internal

import { runDoctor } from './doctor.js';
import { inspectCommand } from './guard.js';
import {
  FEATURED, FEATURED_RECIPES, featuredProduct, inferProduct, recipeGroups,
  sampleCount, NAME_ALIASES,
} from './products.js';
import {
  getAllProducts, getProductApis, getApiParams, clearCatalogCache,
} from './catalog.js';

const base = { type: 'object', additionalProperties: false };

const renderText = (_args, v) => [{ type: 'text', text: typeof v?.text === 'string' ? v.text : JSON.stringify(v) }];

const FEATURED_CODES = FEATURED.map((p) => p.code).join(', ');

function clampInt(v, lo, hi, def) {
  const n = typeof v === 'number' ? v : Number.parseInt(String(v ?? ''), 10);
  if (!Number.isFinite(n)) return def;
  return Math.min(hi, Math.max(lo, Math.round(n)));
}

function tail(s, n) {
  const t = String(s ?? '').trim();
  return t.length <= n ? t : '…' + t.slice(-n);
}

function head(s, n) {
  const t = String(s ?? '');
  return t.length <= n ? t : t.slice(0, n) + '\n… (truncated; narrow the query with filters like --InstanceId / --PageSize / --NextToken)';
}

export function buildToolDefs({ cfg = {}, runImpl, cacheDir = '' }) {
  const {
    profile = '',
    region = '',
    aiMode = 'on',
    readOnly = false,
    timeoutMs: defaultTimeoutMs = 30000,
    maxOutputChars = 18000,
    extraBlockedVerbs = [],
    language = '',
    enableAiMode = true,
  } = cfg;
  const cliBase = { aliyunPath: cfg.aliyunPath ?? '', aiMode, extraEnv: cfg.extraEnv ?? null };
  const catalogOpts = { runImpl, cliOpts: { ...cliBase, timeoutMs: 60000 }, cacheDir };

  // Resolve a product code the user typed (code / alias / Chinese name).
  async function resolveCode(input) {
    const raw = String(input ?? '').trim();
    if (!raw) return null;
    const direct = inferProduct(raw, null);
    if (direct && featuredProduct(direct)) return direct;
    // consult the live catalog for products outside the featured set
    try {
      const { products } = await getAllProducts(catalogOpts);
      return inferProduct(raw, products);
    } catch {
      return direct;
    }
  }

  // -- aliyun_doctor --------------------------------------------------------
  const doctorDef = {
    name: 'aliyun_doctor',
    description:
      'Check the local aliyun CLI environment: installed? version >= 3.5.0 (AI mode floor)? AI mode enabled (the plugin switches the CLI global AI mode ON by default, and re-enables it if it was turned off)? profile configured? credentials actually work (read-only probe)? ' +
      'Returns one status line per layer with the exact next command to run. Run this FIRST when the user asks to set up, install, or troubleshoot aliyun access. ' +
      'AccessKeys are never collected here: profile setup happens in the USER terminal (aliyun configure), this tool only verifies the result.',
    parameters: { ...base, properties: {} },
    timeoutMs: 120000,
    isConcurrencySafe: false,
    output: { schema: { type: 'object', additionalProperties: true }, render: renderText },
    async execute() {
      try {
        const r = await runDoctor({ profile, aiMode, enableAiMode, runImpl, cliOpts: cliBase });
        const rows = r.checks
          .map((c) => `[${c.status.toUpperCase()}] ${c.id}: ${c.detail}${c.next ? `\n  next: ${c.next}` : ''}`)
          .join('\n');
        return { ok: r.ok, text: `aliyun doctor — ${r.summary}\n${rows}` };
      } catch (err) {
        return { ok: false, text: `ERROR internal: ${err?.message ?? err}` };
      }
    },
  };

  // -- aliyun_products ------------------------------------------------------
  const productsDef = {
    name: 'aliyun_products',
    description:
      'List every Alibaba Cloud product the aliyun CLI supports (360+ codes with Chinese names), optionally filtered by a keyword. ' +
      'Use it when the user mentions a product you are unsure about ("有没有 NAS/ DTS/ MSE 的命令？"). ' +
      'Returns product CODE (the token you pass to aliyun_run / aliyun_search) plus the official Chinese name.',
    parameters: {
      ...base,
      properties: {
        keyword: { type: 'string', description: 'Filter by code or Chinese name fragment, e.g. "缓存", "nas", "监控". Optional.' },
        limit: { type: 'integer', description: 'Max rows to return (default 60, clamp 1-400).' },
      },
    },
    timeoutMs: 60000,
    isConcurrencySafe: true,
    output: { schema: { type: 'object', additionalProperties: true }, render: renderText },
    async execute(args) {
      try {
        const { products, count } = await getAllProducts(catalogOpts);
        if (!products.length) {
          return { ok: false, text: 'ERROR no-result: the CLI returned no product catalog. Check the CLI version (>= 3.5.0 for --cli-output json) with aliyun_doctor.' };
        }
        const kw = String(args?.keyword ?? '').trim().toLowerCase();
        const aliasHit = NAME_ALIASES[kw] ?? null;
        const filtered = kw
          ? products.filter((p) => {
              const code = String(p.code).toLowerCase();
              const name = String(p.name).toLowerCase();
              if (aliasHit && code === aliasHit) return true;
              return code.includes(kw) || name.includes(kw) || name.replace(/[\s（）()·®]/g, '').includes(kw.replace(/[\s（）()·]/g, ''));
            })
          : products;
        const limit = clampInt(args?.limit, 1, 400, 60);
        const shown = filtered.slice(0, limit);
        const lines = [
          `products: ${filtered.length}${kw ? ' (matched "' + kw + '")' : ''} of ${count} total`,
          ...shown.map((p) => `  ${p.code.padEnd(22)} ${p.name}`),
        ];
        if (filtered.length > shown.length) {
          lines.push(`… ${filtered.length - shown.length} more (raise limit or narrow keyword)`);
        }
        lines.push('NEXT: aliyun_search {product, keyword} to find the API you need inside one product.');
        return { ok: true, text: lines.join('\n') };
      } catch (err) {
        return { ok: false, text: `ERROR internal: ${err?.message ?? err}` };
      }
    },
  };

  // -- aliyun_search --------------------------------------------------------
  const searchDef = {
    name: 'aliyun_search',
    description:
      'Search ONE product\'s APIs by keyword — this is the authoritative list of what the CLI can do (the CLI searches API names AND Chinese descriptions). ' +
      'ALWAYS use it before guessing a command name. keyword may be Chinese, e.g. aliyun_search {product:"ecs", keyword:"欠费"} returns ReActivateInstances. ' +
      'Returns API names (pass them verbatim as aliyun_run verb) plus their Chinese descriptions.',
    parameters: {
      ...base,
      properties: {
        product: { type: 'string', description: 'Product code, e.g. ecs, rds, r-kvstore, alidns, cdn (see aliyun_products).' },
        keyword: { type: 'string', description: 'Search term; Chinese works, e.g. 欠费 / 快照 / 安全组 / 实例.' },
        limit: { type: 'integer', description: 'Max APIs to return (default 40, clamp 1-200).' },
      },
      required: ['product'],
    },
    timeoutMs: 90000,
    isConcurrencySafe: true,
    output: { schema: { type: 'object', additionalProperties: true }, render: renderText },
    async execute(args) {
      try {
        const code = await resolveCode(args?.product);
        if (!code) {
          return { ok: false, text: `ERROR bad-product: unknown product ${JSON.stringify(String(args?.product ?? ''))}. Use aliyun_products to look up the code. Featured codes: ${FEATURED_CODES}.` };
        }
        const keyword = String(args?.keyword ?? '').trim();
        const { apis } = await getProductApis({ product: code, keyword, ...catalogOpts });
        if (!apis.length) {
          return {
            ok: false,
            text: `ERROR no-result: no API in ${code} matches "${keyword}". Retry with a broader keyword, or call aliyun_search {product:"${code}"} (no keyword) for the full list.`,
          };
        }
        const limit = clampInt(args?.limit, 1, 200, 40);
        const shown = apis.slice(0, limit);
        const lines = [
          `${code}: ${apis.length} API(s)${keyword ? ' matching "' + keyword + '"' : ''}`,
          ...shown.map((a) => `  ${a.name.padEnd(42)} ${String(a.description ?? '').slice(0, 110)}`),
        ];
        if (apis.length > shown.length) lines.push(`… ${apis.length - shown.length} more (raise limit)`);
        lines.push('NEXT: aliyun_params {product, api} for the full parameter list, then aliyun_run to execute.');
        return { ok: true, text: lines.join('\n') };
      } catch (err) {
        return { ok: false, text: `ERROR internal: ${err?.message ?? err}` };
      }
    },
  };

  // -- aliyun_params --------------------------------------------------------
  const paramsDef = {
    name: 'aliyun_params',
    description:
      'Get the FULL parameter table of one API: name, type, required, description, example — plus an official example command. ' +
      'Use it before aliyun_run so the argument names are correct (do not invent parameter names). ' +
      'product = CLI product code, api = API name from aliyun_search (case-insensitive).',
    parameters: {
      ...base,
      properties: {
        product: { type: 'string', description: 'Product code, e.g. ecs.' },
        api: { type: 'string', description: 'API name, e.g. DescribeInstances.' },
      },
      required: ['product', 'api'],
    },
    timeoutMs: 90000,
    isConcurrencySafe: true,
    output: { schema: { type: 'object', additionalProperties: true }, render: renderText },
    async execute(args) {
      try {
        const code = await resolveCode(args?.product);
        if (!code) {
          return { ok: false, text: `ERROR bad-product: unknown product ${JSON.stringify(String(args?.product ?? ''))}. Use aliyun_products.` };
        }
        const api = String(args?.api ?? '').trim();
        if (!api) return { ok: false, text: 'ERROR bad-args: api is required' };
        const { params, example } = await getApiParams({ product: code, api, ...catalogOpts });
        if (!params.length) {
          return {
            ok: false,
            text: `ERROR no-result: no parameter table for ${code} ${api}. Check the API name with aliyun_search {product:"${code}", keyword:"..."}.`,
          };
        }
        const required = params.filter((p) => p.required);
        const lines = [
          `${code} ${api} — ${params.length} parameters (${required.length} required)`,
          ...params.map((p) => `  --${p.name.padEnd(26)} ${String(p.type).padEnd(10)} ${p.required ? 'REQUIRED' : 'optional'}  ${String(p.help ?? '').slice(0, 80)}`),
        ];
        if (example) lines.push(`\nexample: ${example}`);
        return { ok: true, text: lines.join('\n') };
      } catch (err) {
        return { ok: false, text: `ERROR internal: ${err?.message ?? err}` };
      }
    },
  };

  // -- aliyun_run -----------------------------------------------------------
  const runDef = {
    name: 'aliyun_run',
    description:
      'Execute one aliyun CLI API call. product = product code, verb = API name (get it from aliyun_search, e.g. DescribeInstances; both camel and kebab work), ' +
      'args = CLI arguments (get names from aliyun_params, e.g. ["--InstanceId","i-xxx"]). ' +
      'JSON output by default. Destructive APIs (Delete*/Release*/Remove*/...) are BLOCKED until you restate the command and its impact to the user and re-call with confirm:true; ' +
      'configure/utils are always forbidden; readOnly mode allows only read verbs with no confirm escape. ' +
      'Use dryRun:true first for write calls to preview the request without sending it.',
    parameters: {
      ...base,
      properties: {
        product: { type: 'string', description: 'Product code, e.g. ecs, rds, r-kvstore.' },
        verb: { type: 'string', description: 'API name, e.g. DescribeInstances (or describe-instances).' },
        args: {
          type: 'array',
          description: 'CLI arguments in order, e.g. ["--InstanceId","i-abc123"]. Strings, numbers, booleans only.',
          items: { anyOf: [{ type: 'string' }, { type: 'number' }, { type: 'boolean' }] },
        },
        profile: { type: 'string', description: 'Named CLI profile to use for this call (overrides the plugin default).' },
        region: { type: 'string', description: 'Region id for this call, e.g. cn-hangzhou (overrides the plugin default).' },
        output: { type: 'string', enum: ['json', 'text', 'yaml', 'tsv'], description: 'CLI output format. Default json.' },
        timeoutMs: { type: 'integer', description: 'Kill the CLI after this long; clamped to [3000, 300000]. Default 30000.' },
        confirm: { type: 'boolean', description: 'Set true ONLY after restating a destructive command and its impact to the user.' },
        dryRun: { type: 'boolean', description: 'Preview the request without sending it (CLI --cli-dry-run). Recommended before write calls.' },
        pager: { type: 'boolean', description: 'Merge ALL pages of a paginated API into one result (CLI --pager).' },
        query: { type: 'string', description: 'JMESPath expression to filter the response (CLI --cli-query), e.g. "Instances[].InstanceId".' },
        yes: { type: 'boolean', description: 'Skip CLI safety-policy prompts for non-interactive use (CLI --yes).' },
      },
      required: ['product', 'verb'],
    },
    timeoutMs: 330000,
    isConcurrencySafe: false,
    output: { schema: { type: 'object', additionalProperties: true }, render: renderText },
    async execute(args) {
      try {
        const verdict = inspectCommand({
          product: args?.product,
          verb: args?.verb,
          args: Array.isArray(args?.args) ? args.args : null,
          readOnly,
          extraBlockedVerbs,
        });
        // confirm escape lives HERE, not in the guard: guard never mutates its
        // verdict; the tool decides whether a confirmable 'guarded' may
        // proceed after the agent restated the command (confirm:true).
        const confirmed = !verdict.allowed && verdict.code === 'guarded' && verdict.confirmable === true && args?.confirm === true;
        if (!verdict.allowed && !confirmed) {
          if (verdict.code === 'guarded' && verdict.confirmable) {
            return {
              ok: false,
              text:
                `ERROR guarded: ${verdict.reason}.\n` +
                'DESTRUCTIVE — before executing you MUST restate the exact command and its impact to the user and get consent, ' +
                'then re-call aliyun_run with confirm:true. Consider a dryRun:true preview first. If readOnly mode is on there is no escape.',
            };
          }
          return { ok: false, text: `ERROR ${verdict.code}: ${verdict.reason}` };
        }

        const product = String(args?.product).trim().toLowerCase();
        const verb = String(verdict.verb ?? args?.verb).trim();
        const argv = [product, verb];
        for (const a of (Array.isArray(args?.args) ? args.args : [])) argv.push(String(a));

        const prof = typeof args?.profile === 'string' && args.profile.trim() ? args.profile.trim() : profile;
        if (prof) argv.push('--profile', prof);
        const reg = typeof args?.region === 'string' && args.region.trim() ? args.region.trim() : region;
        if (reg) argv.push('--region', reg);
        if (args?.dryRun === true) argv.push('--cli-dry-run');
        if (args?.pager === true) argv.push('--pager');
        if (typeof args?.query === 'string' && args.query.trim()) argv.push('--cli-query', String(args.query).trim());
        if (args?.yes === true) argv.push('--yes');
        if (language) argv.push('--language', language);
        // CLI 3.6.0: '--output json' is REJECTED ("bad flag format --output with
        // field cols= required"). The CLI's default output is already JSON, so
        // we only pass --output when the caller explicitly wants a non-JSON
        // format (cols=Field / yaml / tsv).
        const outFmt = typeof args?.output === 'string' ? args.output.trim().toLowerCase() : '';
        if (outFmt && outFmt !== 'json') argv.push('--output', outFmt);

        const timeoutMs = clampInt(args?.timeoutMs, 3000, 300000, defaultTimeoutMs);
        const r = await runImpl(argv, { ...cliBase, timeoutMs, maxOutputChars });

        if (r.error === 'not-installed') {
          return { ok: false, text: 'ERROR not-installed: aliyun CLI not found. Run aliyun_doctor first for install guidance.' };
        }
        if (r.timedOut) {
          return { ok: false, text: `ERROR timeout: CLI killed after ${timeoutMs}ms (${r.command}). Long queries: raise timeoutMs, narrow with filters, or use pager:true.` };
        }
        if (!r.ok) {
          const detail = [r.stderr && tail(r.stderr, 800), r.stdout && tail(r.stdout, 400)].filter(Boolean).join(' | ');
          const hint = /InvalidAction|not found|Command not found/i.test(detail)
            ? '\nNEXT: that API name may be wrong — check it with aliyun_search {product:"' + product + '", keyword:"..."}.'
            : '';
          return { ok: false, text: `ERROR cli-error: exit ${r.code ?? '?'} for \`${r.command}\`${detail ? '\n' + detail : ''}${hint}` };
        }

        const out = String(r.stdout ?? '');
        {
          let parsed = null;
          try { parsed = JSON.parse(out); } catch { /* CLI printed non-JSON (e.g. cols= table) */ }
          if (parsed !== null) {
            const body = JSON.stringify(parsed);
            if (body.length > maxOutputChars) {
              return { ok: true, text: `OK ${r.command}\n(head ${maxOutputChars} of ${body.length} chars)\n${head(body, maxOutputChars)}` };
            }
            return { ok: true, text: `OK ${r.command}\n${body}` };
          }
        }
        return { ok: true, text: `OK ${r.command}\n${head(out, maxOutputChars)}${r.truncated ? '\n… (output truncated by the plugin)' : ''}` };
      } catch (err) {
        return { ok: false, text: `ERROR internal: ${err?.message ?? err}` };
      }
    },
  };

  // -- aliyun_discover ------------------------------------------------------
  const PROBE_TIMEOUT_MS = 8000;
  const PARALLEL = 3;
  const discoverDef = {
    name: 'aliyun_discover',
    description:
      'Probe which Alibaba Cloud products the account actually uses (cheap read-only calls over the featured set: ecs/vpc/rds/r-kvstore/sls/cms/ram/cdn/alidns/polardb). ' +
      'Call this once after credentials are verified, then aliyun_recommend for the products the user cares about. ' +
      'For a product outside this set, use aliyun_products + aliyun_search instead.',
    parameters: { ...base, properties: {} },
    timeoutMs: 180000,
    isConcurrencySafe: false,
    output: { schema: { type: 'object', additionalProperties: true }, render: renderText },
    async execute() {
      try {
        const results = new Array(FEATURED.length);
        for (let i = 0; i < FEATURED.length; i += PARALLEL) {
          const slice = FEATURED.slice(i, i + PARALLEL);
          await Promise.all(slice.map(async (p, j) => {
            const r = await runImpl(p.probe, { ...cliBase, timeoutMs: PROBE_TIMEOUT_MS });
            results[i + j] = { p, r };
          }));
        }
        if (results.every((x) => x.r.error === 'not-installed')) {
          return { ok: false, text: 'ERROR not-installed: aliyun CLI not found. Run aliyun_doctor first.' };
        }
        const enabled = [];
        const disabled = [];
        for (const { p, r } of results) {
          if (r.ok) {
            const count = sampleCount(p.code, String(r.stdout ?? ''));
            enabled.push(`${p.code} (${p.name})${count !== null ? ` — ${count}` : ''}`);
          } else if (r.timedOut) {
            disabled.push(`${p.code} (timeout)`);
          } else {
            disabled.push(p.code);
          }
        }
        const lines = [
          `discover: ${enabled.length}/${FEATURED.length} featured products enabled`,
          enabled.length ? 'ENABLED:\n  ' + enabled.join('\n  ') : 'ENABLED: (none)',
          disabled.length ? 'NOT enabled: ' + disabled.join(', ') : '',
          'NEXT: aliyun_recommend {product} for the products the user cares about, or aliyun_search for anything else.',
        ].filter(Boolean);
        return { ok: enabled.length > 0, text: lines.join('\n') };
      } catch (err) {
        return { ok: false, text: `ERROR internal: ${err?.message ?? err}` };
      }
    },
  };

  // -- aliyun_recommend -----------------------------------------------------
  const recommendDef = {
    name: 'aliyun_recommend',
    description:
      'Show CURATED shortcuts for one product (ecs/vpc/rds/r-kvstore/sls/cms/ram/cdn/alidns/polardb; aliases like redis->r-kvstore, dns->alidns accepted). ' +
      'Groups: daily read-only inspections, common maintenance (write), high-risk operations (Delete*/Release* — advisory only, always restate before confirming). ' +
      'This is only a SUBSET: for the complete API list of a product use aliyun_search, and for parameter names use aliyun_params.',
    parameters: {
      ...base,
      properties: { product: { type: 'string', description: 'Product code or common alias, e.g. ecs, redis, dns, oss.' } },
      required: ['product'],
    },
    timeoutMs: 30000,
    isConcurrencySafe: true,
    output: { schema: { type: 'object', additionalProperties: true }, render: renderText },
    async execute(args) {
      try {
        const code = await resolveCode(args?.product);
        if (!code) {
          return { ok: false, text: `ERROR bad-product: no catalog entry for ${JSON.stringify(String(args?.product ?? ''))}. Use aliyun_products to look it up. Featured codes: ${FEATURED_CODES}.` };
        }
        const groups = recipeGroups(code);
        if (!groups) {
          return {
            ok: true,
            text: `No curated shortcuts for "${code}".\nNEXT: aliyun_search {product:"${code}"} for the complete API list, or aliyun_search {product:"${code}", keyword:"..."} to find a specific API.`,
          };
        }
        const name = featuredProduct(code)?.name ?? code;
        const lines = [`recommend — ${name} (${code}) — CURATED SUBSET`];
        for (const [key, g] of Object.entries(groups.groups)) {
          lines.push(`\n${g.label} [${key}]:`);
          for (const item of g.items) {
            lines.push(`  • ${item.title}\n    aliyun_run {product: "${item.product}", verb: "${item.verb}", args: ${JSON.stringify(item.args)}}`);
          }
        }
        lines.push('\nFor the COMPLETE API list of this product: aliyun_search {product: "' + code + '"}.');
        return { ok: true, text: lines.join('\n') };
      } catch (err) {
        return { ok: false, text: `ERROR internal: ${err?.message ?? err}` };
      }
    },
  };

  return [doctorDef, productsDef, searchDef, paramsDef, runDef, discoverDef, recommendDef];
}

export { clearCatalogCache };

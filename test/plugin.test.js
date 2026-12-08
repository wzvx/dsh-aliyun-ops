// test/plugin.test.js — apply() against a fake ctx: registration, dispose
// wiring, duplicate tolerance, config normalization, skill self-install.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { apply, name, inject } from '../index.js';

async function tmpSkills() {
  return fs.mkdtemp(path.join(os.tmpdir(), 'dsh-aliyun-skills-'));
}

function fakeCtx({ preRegistered = [] } = {}) {
  const registered = [...preRegistered];
  const effects = [];
  const logs = [];
  const ctx = {
    tools: {
      register: (def) => {
        if (registered.some((r) => r.name === def.name)) {
          throw new Error('tool "' + def.name + '" is already registered');
        }
        registered.push(def);
        return () => {
          const i = registered.findIndex((r) => r.name === def.name);
          if (i >= 0) registered.splice(i, 1);
        };
      },
    },
    effect: (fn, label) => effects.push({ fn, label }),
    logger: { info: (m) => logs.push(String(m)) },
  };
  return { ctx, registered, effects, logs };
}

test('plugin identity: name matches cordis.patch.yml id, inject is tools-only', async () => {
  assert.equal(name, 'aliyun');
  assert.deepEqual(inject, ['tools']);
  const patch = await fs.readFile(new URL('../cordis.patch.yml', import.meta.url), 'utf8');
  assert.match(patch, /id: aliyun/);
  assert.match(patch, /name: dsh-aliyun-ops/);
});

const TOOL_NAMES = ['aliyun_doctor', 'aliyun_products', 'aliyun_search', 'aliyun_params', 'aliyun_run', 'aliyun_discover', 'aliyun_recommend'];

test('apply registers exactly the seven tools and wires disposal', async () => {
  const { ctx, registered, effects } = fakeCtx();
  apply(ctx, { skillsDir: await tmpSkills() });
  assert.deepEqual(registered.map((d) => d.name), TOOL_NAMES);
  assert.equal(effects.length, TOOL_NAMES.length);
  // Cordis runs an effect hook AT MOUNT and adopts its RETURN VALUE as the
  // teardown. A hook that calls dispose during mount unregisters the tool the
  // instant it registers (the 2026-12-08 invisible-tools incident): the hook
  // must return the disposer, and only fiber teardown may unregister.
  const disposers = effects.map((e) => e.fn());
  assert.equal(registered.length, TOOL_NAMES.length, 'mount hooks must NOT unregister');
  for (const d of disposers) assert.equal(typeof d, 'function', 'effect hook must RETURN the disposer');
  for (const d of disposers) d();
  assert.equal(registered.length, 0, 'teardown must unregister');
});

test('stale registration (toggle off/on) degrades with warning, others still load', async () => {
  const stale = { name: 'aliyun_run' };
  const { ctx, registered, logs } = fakeCtx({ preRegistered: [stale] });
  apply(ctx, { skillsDir: await tmpSkills() });
  // The stale stub never gets a REAL registration (register throws first);
  // the other three tools still load and aliyun_run's skip is only a warning.
  assert.deepEqual(registered.map((d) => d.name).sort(), ['aliyun_discover', 'aliyun_doctor', 'aliyun_params', 'aliyun_products', 'aliyun_recommend', 'aliyun_run', 'aliyun_search'].sort());
  for (const d of registered) {
    if (d.name !== 'aliyun_run') assert.equal(typeof d.execute, 'function');
  }
  assert.ok(logs.some((m) => m.includes('aliyun_run') && m.includes('not re-registered')));
  assert.ok(logs.some((m) => m.includes('aliyun_run') && m.includes('not re-registered')));
});

test('hostile ctx without effect surface still activates all tools', () => {
  const registered = [];
  apply({
    tools: { register: (def) => { registered.push(def); return undefined; } },
  }, {});
  assert.equal(registered.length, TOOL_NAMES.length);
});

test('config normalization: readOnly reaches the guard, clamps applied', async () => {
  const { ctx, registered } = fakeCtx();
  apply(ctx, { readOnly: true, timeoutMs: 999999, maxOutputChars: 1, extraBlockedVerbs: ['migrate'], profile: 'work' });
  const run = registered.find((d) => d.name === 'aliyun_run');
  // write verb blocked BEFORE any spawn attempt (offline-safe)
  const r = await run.execute({ product: 'ecs', verb: 'reboot-instance', confirm: true });
  assert.equal(r.ok, false);
  assert.match(r.text, /readOnly/);
  const migrate = await run.execute({ product: 'ecs', verb: 'migrate-instance' });
  assert.match(migrate.text, /^ERROR guarded/);
  // timeoutMs clamp is invisible here but must not throw; aiMode default on
  const discover = registered.find((d) => d.name === 'aliyun_discover');
  assert.equal(typeof discover.execute, 'function');
});

test('invalid aiMode falls back to on; booleans coerce safely', async () => {
  const { ctx, registered, logs } = fakeCtx();
  apply(ctx, { aiMode: 'WHENEVER', readOnly: 'yes-but-no', skillsDir: await tmpSkills() });
  assert.equal(registered.length, TOOL_NAMES.length);
  const run = registered.find((d) => d.name === 'aliyun_run');
  // readOnly must NOT be truthy-coerced: a DESTRUCTIVE verb asks for
  // confirm (offline — guard rejects before any spawn attempt)
  const r = await run.execute({ product: 'ecs', verb: 'delete-instance' });
  assert.match(r.text, /^ERROR guarded/);
  assert.match(r.text, /confirm:true/);
  assert.ok(logs.some((m) => m.includes('ready')));
});

test('activation switches the CLI global AI mode ON by default', async () => {
  const calls = [];
  const runImpl = async (argv) => {
    const a = argv.join(' ');
    calls.push(a);
    if (a === 'version') return { ok: true, code: 0, stdout: '3.6.0', stderr: '', error: null, timedOut: false, command: a };
    if (a === 'configure ai-mode show') return { ok: true, code: 0, stdout: '{"enabled": false}', stderr: '', error: null, timedOut: false, command: a };
    if (a === 'configure ai-mode enable') return { ok: true, code: 0, stdout: '', stderr: '', error: null, timedOut: false, command: a };
    return { ok: true, code: 0, stdout: '{}', stderr: '', error: null, timedOut: false, command: a };
  };
  const { ctx } = fakeCtx();
  apply(ctx, { skillsDir: await tmpSkills(), runImpl });
  for (let i = 0; i < 30 && !calls.includes('configure ai-mode enable'); i++) {
    await new Promise((r) => setTimeout(r, 50));
  }
  assert.ok(calls.includes('configure ai-mode enable'), 'activation must enable the global AI mode');
});

test('enableAiMode:false leaves the CLI global AI mode untouched', async () => {
  const calls = [];
  const runImpl = async (argv) => {
    const a = argv.join(' ');
    calls.push(a);
    return { ok: true, code: 0, stdout: '3.6.0', stderr: '', error: null, timedOut: false, command: a };
  };
  const { ctx } = fakeCtx();
  apply(ctx, { skillsDir: await tmpSkills(), runImpl, enableAiMode: false });
  await new Promise((r) => setTimeout(r, 300));
  assert.ok(!calls.includes('configure ai-mode enable'), 'must not enable the global AI mode');
  assert.ok(!calls.some((c) => c.startsWith('configure ai-mode')), 'must not touch ai-mode at all');
});

test('skill self-installs into skillsDir override', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-aliyun-plugin-'));
  const { ctx } = fakeCtx();
  apply(ctx, { skillsDir: tmp });
  const dst = path.join(tmp, 'aliyun-ops', 'SKILL.md');
  let text = null;
  for (let i = 0; i < 20 && text === null; i++) {
    await new Promise((r) => setTimeout(r, 100));
    try { text = await fs.readFile(dst, 'utf8'); } catch { /* not yet */ }
  }
  assert.ok(text, 'skill file should appear within ~2s');
  assert.match(text, /name: aliyun-ops/);
  assert.match(text, /dsh-aliyun-managed:/);
});

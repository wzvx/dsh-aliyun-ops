// test/ai-mode.test.js — lib/ai-mode.js: parse + idempotent global AI-mode switch.
// Fully offline: the CLI is injected as runImpl.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseAiModeShow, ensureAiMode } from '../lib/ai-mode.js';

function recorder(script) {
  const calls = [];
  const impl = async (argv, opts) => {
    calls.push(argv.join(' '));
    return script(argv, opts);
  };
  impl.calls = calls;
  return impl;
}

const ok = (stdout) => async () => ({ ok: true, code: 0, stdout, stderr: '', error: null, timedOut: false, command: 'aliyun …' });

test('parseAiModeShow: normal JSON', () => {
  const r = parseAiModeShow('{"enabled": true, "config_file": "C:\\\\x\\\\ai-mode.json"}');
  assert.equal(r.enabled, true);
  assert.match(r.configFile, /ai-mode\.json/);
});

test('parseAiModeShow: disabled', () => {
  assert.equal(parseAiModeShow('{"enabled": false}').enabled, false);
});

test('parseAiModeShow: unreadable input never guesses', () => {
  assert.equal(parseAiModeShow('').enabled, null);
  assert.equal(parseAiModeShow('AI mode is currently ON').enabled, null);
  assert.equal(parseAiModeShow('{"other": 1}').enabled, null);
  assert.equal(parseAiModeShow('[1,2]').enabled, null);
  assert.equal(parseAiModeShow(null).enabled, null);
});

test('ensureAiMode: already on -> no enable call', async () => {
  const impl = recorder(ok('{"enabled": true, "config_file": "/home/u/.aliyun/ai-mode.json"}'));
  const r = await ensureAiMode({ runImpl: impl });
  assert.equal(r.status, 'already-on');
  assert.equal(r.enabled, true);
  assert.equal(impl.calls.length, 1);
  assert.equal(impl.calls[0], 'configure ai-mode show');
});

test('ensureAiMode: off -> enables and re-verifies', async () => {
  let on = false;
  const impl = recorder(async (argv) => {
    const a = argv.join(' ');
    if (a === 'configure ai-mode show') return { ok: true, code: 0, stdout: JSON.stringify({ enabled: on }), stderr: '', error: null, timedOut: false, command: a };
    if (a === 'configure ai-mode enable') { on = true; return { ok: true, code: 0, stdout: '', stderr: '', error: null, timedOut: false, command: a }; }
    throw new Error('unexpected ' + a);
  });
  const r = await ensureAiMode({ runImpl: impl });
  assert.equal(r.status, 'enabled');
  assert.equal(r.enabled, true);
  assert.deepEqual(impl.calls, ['configure ai-mode show', 'configure ai-mode enable', 'configure ai-mode show']);
});

test('ensureAiMode: enable fails -> failed:<msg>, no throw', async () => {
  const impl = recorder(async (argv) => {
    const a = argv.join(' ');
    if (a === 'configure ai-mode show') return { ok: true, code: 0, stdout: '{"enabled": false}', stderr: '', error: null, timedOut: false, command: a };
    return { ok: false, code: 1, stdout: '', stderr: 'boom', error: null, timedOut: false, command: a };
  });
  const r = await ensureAiMode({ runImpl: impl });
  assert.match(r.status, /^failed:/);
});

test('ensureAiMode: enable ran but did not take effect -> failed', async () => {
  const impl = recorder(async () => ({ ok: true, code: 0, stdout: '{"enabled": false}', stderr: '', error: null, timedOut: false, command: 'aliyun …' }));
  const r = await ensureAiMode({ runImpl: impl });
  assert.equal(r.status, 'failed:enable-did-not-take-effect');
});

test('ensureAiMode: unreadable state -> unknown, never enables blindly', async () => {
  const impl = recorder(async () => ({ ok: true, code: 0, stdout: 'not json', stderr: '', error: null, timedOut: false, command: 'aliyun …' }));
  const r = await ensureAiMode({ runImpl: impl });
  assert.equal(r.status, 'unknown');
  assert.equal(impl.calls.length, 1);
});

test('ensureAiMode: runner throws -> failed, promise never rejects', async () => {
  const impl = async () => { throw new Error('spawn exploded'); };
  const r = await ensureAiMode({ runImpl: impl });
  assert.match(r.status, /^failed:/);
  assert.match(r.status, /spawn exploded/);
});

test('ensureAiMode: CLI missing -> failed:not-installed', async () => {
  const impl = recorder(async () => ({ ok: false, code: null, stdout: '', stderr: '', error: 'not-installed', timedOut: false, command: 'aliyun …' }));
  const r = await ensureAiMode({ runImpl: impl });
  assert.equal(r.status, 'failed:not-installed');
});

test('ensureAiMode: no runner -> failed:no-runner', async () => {
  const r = await ensureAiMode({});
  assert.equal(r.status, 'failed:no-runner');
});
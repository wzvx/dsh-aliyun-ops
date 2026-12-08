// test/cli.test.js — lib/cli.js runCli: all process interaction via injected
// spawnImpl; resolveCliPath auto-probing is bypassed with an explicit
// aliyunPath or cliResolver, so nothing here touches a real 'aliyun'.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { runCli, resolveCliPath, clearCliPathCache, DEFAULT_TIMEOUT_MS } from '../lib/cli.js';

function fakeSpawn(script) {
  const calls = [];
  const impl = (cmd, args, opts) => {
    const c = new EventEmitter();
    c.stdout = new EventEmitter();
    c.stderr = new EventEmitter();
    c.kill = () => { c.emit('close', 1); };
    calls.push({ cmd, args, opts });
    queueMicrotask(() => {
      if (script.envCheck) {
        if (opts.env.ALIBABA_CLOUD_CLI_AI_MODE !== script.envCheck) {
          c.emit('error', Object.assign(new Error('env mismatch'), { code: 'EAI-MODE' }));
          return;
        }
      }
      if (script.error) {
        c.emit('error', Object.assign(new Error(script.error), { code: script.errorCode }));
        return;
      }
      if (script.stdout !== undefined) c.stdout.emit('data', script.stdout);
      if (script.stderr !== undefined) c.stderr.emit('data', script.stderr);
      queueMicrotask(() => c.emit('close', script.code ?? 0));
    });
    return c;
  };
  impl.calls = calls;
  return impl;
}

test('runCli: ok path returns code/stdout and command line', async () => {
  const impl = fakeSpawn({ stdout: '{"x":1}\n', code: 0 });
  const r = await runCli(['ecs', 'describe-instances'], { aliyunPath: 'C:/bin/aliyun.exe', spawnImpl: impl });
  assert.equal(r.ok, true);
  assert.equal(r.code, 0);
  assert.equal(r.stdout, '{"x":1}\n');
  assert.equal(r.error, null);
  assert.equal(r.timedOut, false);
  assert.match(r.command, /aliyun\.exe ecs describe-instances/);
  assert.equal(impl.calls[0].args.join(' '), 'ecs describe-instances');
});

test('runCli: injects AI mode env by default, honors off/auto', async () => {
  const a = await runCli(['version'], { aliyunPath: 'aliyun.exe', spawnImpl: fakeSpawn({ envCheck: '1' }) });
  assert.equal(a.ok, true);
  const b = await runCli(['version'], { aliyunPath: 'aliyun.exe', aiMode: 'off', spawnImpl: fakeSpawn({ envCheck: '0' }) });
  assert.equal(b.ok, true);
  // 'auto': env key must NOT be set (fakeSpawn envCheck '1' -> mismatch error)
  let saw;
  const c = await runCli(['version'], {
    aliyunPath: 'aliyun.exe', aiMode: 'auto',
    spawnImpl: (cmd, args, opts) => {
      saw = opts.env;
      const ee = new EventEmitter();
      ee.stdout = new EventEmitter();
      ee.stderr = new EventEmitter();
      ee.kill = () => ee.emit('close', 1);
      queueMicrotask(() => ee.emit('close', 0));
      return ee;
    },
  });
  assert.equal(c.ok, true);
  assert.ok(!('ALIBABA_CLOUD_CLI_AI_MODE' in saw));
});

test('runCli: non-zero exit is ok:false with code', async () => {
  const r = await runCli(['ecs', 'nope'], { aliyunPath: 'a.exe', spawnImpl: fakeSpawn({ stderr: 'boom', code: 3 }) });
  assert.equal(r.ok, false);
  assert.equal(r.code, 3);
  assert.equal(r.stderr, 'boom');
});

test('runCli: ENOENT maps to not-installed', async () => {
  const r = await runCli(['version'], { aliyunPath: 'gone.exe', spawnImpl: fakeSpawn({ error: 'spawn gone.exe ENOENT', errorCode: 'ENOENT' }) });
  assert.equal(r.error, 'not-installed');
  assert.equal(r.ok, false);
});

test('runCli: timeout sets timedOut and ok:false', async () => {
  const c = new EventEmitter();
  c.stdout = new EventEmitter();
  c.stderr = new EventEmitter();
  c.kill = () => c.emit('close', null);
  const r = await runCli(['ecs', 'wait'], { aliyunPath: 'a.exe', timeoutMs: 30, spawnImpl: () => c });
  assert.equal(r.ok, false);
  assert.equal(r.timedOut, true);
});

test('runCli: stdout over maxOutputChars is truncated', async () => {
  const big = 'x'.repeat(60000);
  const r = await runCli(['oss', 'ls'], { aliyunPath: 'a.exe', maxOutputChars: 1000, spawnImpl: fakeSpawn({ stdout: big }) });
  assert.equal(r.truncated, true);
  assert.equal(r.stdout.length, 1000);
});

test('runCli: rejects argv with control characters without spawning', async () => {
  const impl = fakeSpawn({});
  const r = await runCli(['ecs\ndev'], { aliyunPath: 'a.exe', spawnImpl: impl });
  assert.equal(r.error, 'bad-args');
  assert.equal(impl.calls.length, 0);
});

test('runCli: missing CLI resolves to not-installed', async () => {
  const r = await runCli(['version'], { cliResolver: () => null, spawnImpl: fakeSpawn({}) });
  assert.equal(r.error, 'not-installed');
});

test('resolveCliPath: explicit aliyunPath wins over env, no probing', () => {
  clearCliPathCache();
  const r = resolveCliPath({ aliyunPath: ' D:/x/aliyun.exe ' });
  assert.equal(r.path, 'D:/x/aliyun.exe');
  assert.equal(r.source, 'explicit');
  const r2 = resolveCliPath({ env: { ALIYUN_CLI_PATH: 'D:/y/aliyun.exe' } });
  assert.equal(r2.path, 'D:/y/aliyun.exe');
  assert.equal(r2.source, 'explicit');
});

test('DEFAULT_TIMEOUT_MS stays 30s', () => {
  assert.equal(DEFAULT_TIMEOUT_MS, 30000);
});

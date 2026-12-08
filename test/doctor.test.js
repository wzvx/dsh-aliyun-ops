// test/doctor.test.js — lib/doctor.js runDoctor state matrix via runImpl stub.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runDoctor, parseVersion, compareVersions, AI_MODE_MIN_VERSION } from '../lib/doctor.js';

function stub(map) {
  // map: fn(argv) -> {ok, stdout, stderr, error?, timedOut?, command?}
  const calls = [];
  const impl = async (argv, opts) => {
    calls.push(argv.join(' '));
    return map(argv)(argv, opts);
  };
  impl.calls = calls;
  return impl;
}

test('parseVersion and compareVersions basics', () => {
  assert.deepEqual(parseVersion('Aliyun CLI Version: 3.5.2'), [3, 5, 2]);
  assert.deepEqual(parseVersion('3.4.1'), [3, 4, 1]);
  assert.equal(parseVersion('no version here'), null);
  assert.ok(compareVersions([3, 5, 2], AI_MODE_MIN_VERSION) > 0);
  assert.ok(compareVersions([3, 4, 9], AI_MODE_MIN_VERSION) < 0);
  assert.equal(compareVersions([3, 5, 0], AI_MODE_MIN_VERSION), 0);
});

test('missing CLI short-circuits with install hint', async () => {
  const r = await runDoctor({ runImpl: async () => ({ ok: false, error: 'not-installed', stderr: '', stdout: '' }) });
  assert.equal(r.ok, false);
  assert.equal(r.checks.length, 1);
  assert.equal(r.checks[0].id, 'installed');
  assert.equal(r.checks[0].status, 'fail');
  assert.match(r.checks[0].next, /winget|brew|install\.sh/);
});

test('healthy environment: all pass', async () => {
  const impl = stub((argv) => async () => {
    const a = argv.join(' ');
    if (a.startsWith('version')) return { ok: true, stdout: 'Aliyun CLI Version: 3.5.2', stderr: '', command: 'aliyun version' };
    if (a.includes('ai-mode show')) return { ok: true, stdout: '{"enabled": true}', stderr: '' };
    if (a.includes('configure list')) return { ok: true, stdout: 'default | RegionId: cn-hangzhou\nwork | RegionId: cn-beijing', stderr: '' };
    if (a.includes('GetCallerIdentity')) return { ok: true, stdout: '{"Arn":"acs:ram::123456:user/admin"}', stderr: '' };
    throw new Error('unexpected ' + a);
  });
  const r = await runDoctor({ runImpl: impl });
  assert.equal(r.ok, true);
  assert.equal(r.summary, 'all checks passed');
  assert.deepEqual(r.checks.map((c) => c.status), ['pass', 'pass', 'pass', 'pass', 'pass']);
  assert.match(r.checks[4].detail, /123456/);
});

test('version below 3.5.0 warns with upgrade hint', async () => {
  const impl = stub((argv) => async () => {
    const a = argv.join(' ');
    if (a.startsWith('version')) return { ok: true, stdout: '3.4.1', stderr: '' };
    if (a.includes('ai-mode show')) return { ok: true, stdout: '{"enabled": false}', stderr: '' };
    if (a.includes('configure list')) return { ok: true, stdout: 'default | RegionId: cn-hangzhou', stderr: '' };
    return { ok: true, stdout: '{"Arn":"acs:ram::1:u/x"}', stderr: '' };
  });
  const r = await runDoctor({ runImpl: impl });
  const version = r.checks.find((c) => c.id === 'version');
  assert.equal(version.status, 'warn');
  assert.match(version.next, /upgrade/i);
});

test('enableAiMode:false keeps a disabled AI mode as a warn (opt-out honoured)', async () => {
  const impl = stub((argv) => async () => {
    const a = argv.join(' ');
    if (a.startsWith('version')) return { ok: true, stdout: '3.5.2', stderr: '' };
    if (a.includes('ai-mode show')) return { ok: true, stdout: '{"enabled": false}', stderr: '' };
    if (a.includes('configure list')) return { ok: true, stdout: 'default | x', stderr: '' };
    return { ok: true, stdout: '{}', stderr: '' };
  });
  const r = await runDoctor({ runImpl: impl, enableAiMode: false });
  const ai = r.checks.find((c) => c.id === 'ai-mode');
  assert.equal(ai.status, 'warn');
  assert.match(ai.next, /ai-mode enable/);
});

test('enableAiMode default: a disabled AI mode is switched ON and reported as pass', async () => {
  let on = false;
  const impl = stub((argv) => async () => {
    const a = argv.join(' ');
    if (a.startsWith('version')) return { ok: true, stdout: '3.6.0', stderr: '' };
    if (a === 'configure ai-mode show') return { ok: true, stdout: JSON.stringify({ enabled: on }), stderr: '' };
    if (a === 'configure ai-mode enable') { on = true; return { ok: true, stdout: '', stderr: '' }; }
    if (a.includes('configure list')) return { ok: true, stdout: 'default | x', stderr: '' };
    return { ok: true, stdout: '{}', stderr: '' };
  });
  const r = await runDoctor({ runImpl: impl });
  const ai = r.checks.find((c) => c.id === 'ai-mode');
  assert.equal(ai.status, 'pass');
  assert.match(ai.detail, /enabled it now/i);
  assert.equal(on, true);
});

test('no profiles fails with configure-in-terminal hint (no AK in chat)', async () => {
  const impl = stub((argv) => async () => {
    const a = argv.join(' ');
    if (a.startsWith('version')) return { ok: true, stdout: '3.5.2', stderr: '' };
    if (a.includes('ai-mode show')) return { ok: true, stdout: '{"enabled": true}', stderr: '' };
    if (a.includes('configure list')) return { ok: false, code: 1, stdout: 'no profiles', stderr: '' };
    return { ok: false, code: 1, stdout: '', stderr: 'InvalidAccessKeyId' };
  });
  const r = await runDoctor({ runImpl: impl });
  const prof = r.checks.find((c) => c.id === 'profile');
  assert.equal(prof.status, 'fail');
  assert.match(prof.next, /YOUR terminal/);
  const cred = r.checks.find((c) => c.id === 'credential');
  assert.equal(cred.status, 'fail');
  assert.match(cred.next, /YOUR terminal/);
});

test('network timeout on credential probe becomes warn', async () => {
  const impl = stub((argv) => async () => {
    const a = argv.join(' ');
    if (a.startsWith('version')) return { ok: true, stdout: '3.5.2', stderr: '' };
    if (a.includes('ai-mode show')) return { ok: true, stdout: '{"enabled": true}', stderr: '' };
    if (a.includes('configure list')) return { ok: true, stdout: 'default | x', stderr: '' };
    return { ok: false, timedOut: true, stdout: '', stderr: '' };
  });
  const r = await runDoctor({ runImpl: impl });
  assert.equal(r.checks.find((c) => c.id === 'credential').status, 'warn');
});

test('profile layer ignores the table header and dashes separator (CLI 3.6.0)', async () => {
  const impl = stub((argv) => async () => {
    const a = argv.join(' ');
    if (a.startsWith('version')) return { ok: true, stdout: '3.6.0', stderr: '' };
    if (a.includes('ai-mode show')) return { ok: true, stdout: '{"enabled": true}', stderr: '' };
    if (a.includes('configure list')) {
      return { ok: true, stdout: [
        'Profile   | Credential         | Valid   | Region     | Language',
        '--------- | ------------------ | ------- | ---------- | --------',
        'default * | AK:***J6Q          | Valid   | me-east-1  | zh',
      ].join('\n'), stderr: '' };
    }
    return { ok: true, stdout: '{"Arn":"acs:ram::1:u/x"}', stderr: '' };
  });
  const r = await runDoctor({ runImpl: impl });
  const prof = r.checks.find((c) => c.id === 'profile');
  assert.equal(prof.status, 'pass');
  assert.match(prof.detail, /default/);
  assert.ok(!/Profile,/.test(prof.detail), 'header row must not be listed as a profile');
  assert.ok(!/---/.test(prof.detail), 'separator row must not be listed as a profile');
});

test('unparseable ai-mode output degrades to warn, not crash', async () => {
  const impl = stub((argv) => async () => {
    const a = argv.join(' ');
    if (a.startsWith('version')) return { ok: true, stdout: '3.5.2', stderr: '' };
    if (a.includes('ai-mode show')) return { ok: true, stdout: 'AI mode is currently ON', stderr: '' };
    if (a.includes('configure list')) return { ok: true, stdout: 'default | x', stderr: '' };
    return { ok: true, stdout: '{}', stderr: '' };
  });
  const r = await runDoctor({ runImpl: impl });
  assert.equal(r.checks.find((c) => c.id === 'ai-mode').status, 'warn');
});

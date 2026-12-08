// test/tools.test.js — the four tool defs via injected runImpl stubs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildToolDefs } from '../lib/tools.js';
import { clearCatalogCache } from '../lib/catalog.js';

function stubRun(script) {
  const calls = [];
  const impl = async (argv, opts) => {
    calls.push({ argv: [...argv], opts });
    return script(argv, opts);
  };
  impl.calls = calls;
  return impl;
}

const okRun = (stdout = '{"TotalCount": 3}') => async () => ({ ok: true, code: 0, stdout, stderr: '', timedOut: false, truncated: false, error: null, command: 'aliyun …' });

function defs(stub) {
  return buildToolDefs({ cfg: { profile: 'work', region: 'cn-beijing', extraBlockedVerbs: ['migrate'] }, runImpl: stub });
}
const def = (stub, name) => defs(stub).find((d) => d.name === name);

test('tool names and render shape (v2.0: seven tools)', () => {
  const list = defs(okRun());
  assert.deepEqual(list.map((d) => d.name), [
    'aliyun_doctor', 'aliyun_products', 'aliyun_search', 'aliyun_params',
    'aliyun_run', 'aliyun_discover', 'aliyun_recommend',
  ]);
  const rendered = list[3].output.render({}, { text: 'hello' });
  assert.deepEqual(rendered, [{ type: 'text', text: 'hello' }]);
});

test('run: read verb builds argv with profile/region/output flags', async () => {
  const stub = stubRun(okRun());
  const r = await def(stub, 'aliyun_run').execute({ product: 'ecs', verb: 'describe-instances' });
  assert.equal(r.ok, true);
  const call = stub.calls[0];
  assert.deepEqual(call.argv.slice(0, 2), ['ecs', 'describe-instances']);
  assert.ok(call.argv.includes('--profile') && call.argv.includes('work'));
  assert.ok(call.argv.includes('--region') && call.argv.includes('cn-beijing'));
  // CLI 3.6.0 rejects '--output json'; the default output is already JSON
  assert.ok(!call.argv.includes('--output'));
  assert.match(r.text, /TotalCount/);
});

test('run: destructive verb blocked until confirm:true, then passes', async () => {
  const stub = stubRun(okRun());
  const tool = def(stub, 'aliyun_run');
  const blocked = await tool.execute({ product: 'ecs', verb: 'delete-instance', args: ['--instance-id', 'i-1'] });
  assert.equal(blocked.ok, false);
  assert.match(blocked.text, /^ERROR guarded/);
  assert.match(blocked.text, /confirm:true/);
  assert.equal(stub.calls.length, 0);
  const pass = await tool.execute({ product: 'ecs', verb: 'delete-instance', args: ['--instance-id', 'i-1'], confirm: true });
  assert.equal(pass.ok, true);
  assert.deepEqual(stub.calls[0].argv.slice(0, 4), ['ecs', 'delete-instance', '--instance-id', 'i-1']);
});

test('run: readOnly blocks write verbs even with confirm', async () => {
  const list = buildToolDefs({ cfg: { readOnly: true }, runImpl: okRun() });
  const r = await list.find((d) => d.name === 'aliyun_run').execute({ product: 'ecs', verb: 'reboot-instance', confirm: true });
  assert.equal(r.ok, false);
  assert.match(r.text, /^ERROR guarded/);
  assert.match(r.text, /readOnly/);
});

test('run: extraBlockedVerbs guard (migrate blocked, confirmable)', async () => {
  const r = await def(okRun(), 'aliyun_run').execute({ product: 'ecs', verb: 'migrate-instance' });
  assert.match(r.text, /^ERROR guarded/);
});

test('run: configure is forbidden outright', async () => {
  const r = await def(okRun(), 'aliyun_run').execute({ product: 'configure', verb: 'show' });
  assert.match(r.text, /^ERROR forbidden/);
});

test('run: CLI failure surfaces exit code and stderr tail', async () => {
  const stub = stubRun(async () => ({ ok: false, code: 2, stdout: '', stderr: 'InvalidAction.NotFound: no such api', timedOut: false, error: null, command: 'aliyun ecs nope' }));
  const r = await def(stub, 'aliyun_run').execute({ product: 'ecs', verb: 'nope' });
  assert.equal(r.ok, false);
  assert.match(r.text, /^ERROR cli-error: exit 2/);
  assert.match(r.text, /InvalidAction/);
});

test('run: timeout maps to ERROR timeout with hint', async () => {
  const stub = stubRun(async () => ({ ok: false, code: null, stdout: '', stderr: '', timedOut: true, error: null, command: 'aliyun ecs describe-instances' }));
  const r = await def(stub, 'aliyun_run').execute({ product: 'ecs', verb: 'describe-instances', timeoutMs: 5000 });
  assert.match(r.text, /^ERROR timeout: CLI killed after 5000ms/);
});

test('run: not-installed routes to doctor hint', async () => {
  const stub = stubRun(async () => ({ ok: false, code: null, stdout: '', stderr: '', error: 'not-installed', timedOut: false, command: '' }));
  const r = await def(stub, 'aliyun_run').execute({ product: 'ecs', verb: 'get' });
  assert.match(r.text, /^ERROR not-installed/);
  assert.match(r.text, /aliyun_doctor/);
});

test('run: non-JSON json output is passed through with ok', async () => {
  const stub = stubRun(okRun('InstanceId\tName\ni-1\tweb'));
  const r = await def(stub, 'aliyun_run').execute({ product: 'ecs', verb: 'describe-instances' });
  assert.equal(r.ok, true);
  assert.match(r.text, /i-1/);
});

test('run: oversized JSON body is headed with a truncation note', async () => {
  const big = JSON.stringify({ Items: 'x'.repeat(50000) });
  const stub = stubRun(okRun(big));
  const r = await def(stub, 'aliyun_run').execute({ product: 'ecs', verb: 'describe-instances' });
  assert.equal(r.ok, true);
  assert.match(r.text, /truncated/);
  assert.ok(r.text.length < big.length / 2);
});

test('run: control characters in args are bad-args before spawn', async () => {
  const stub = stubRun(okRun());
  const r = await def(stub, 'aliyun_run').execute({ product: 'ecs', verb: 'get', args: ['bad\nx'] });
  assert.match(r.text, /^ERROR bad-args/);
  assert.equal(stub.calls.length, 0);
});

test('doctor tool: renders layered status with summary', async () => {
  const stub = stubRun(async (argv) => {
    const a = argv.join(' ');
    if (a.startsWith('version')) return { ok: true, code: 0, stdout: '3.5.2', stderr: '', error: null, timedOut: false, command: 'aliyun version' };
    if (a.includes('ai-mode show')) return { ok: true, code: 0, stdout: '{"enabled": true}', stderr: '', error: null, timedOut: false, command: '' };
    if (a.includes('configure list')) return { ok: true, code: 0, stdout: 'default | RegionId: cn-hangzhou', stderr: '', error: null, timedOut: false, command: '' };
    return { ok: true, code: 0, stdout: '{"Arn":"acs:ram::123456:user/admin"}', stderr: '', error: null, timedOut: false, command: '' };
  });
  const r = await def(stub, 'aliyun_doctor').execute({});
  assert.equal(r.ok, true);
  assert.match(r.text, /PASS/);
  assert.match(r.text, /all checks passed/);
  assert.match(r.text, /123456/);
});

test('discover: enabled products with counts, disabled without', async () => {
  const stub = stubRun(async (argv) => {
    const a = argv.join(' ');
    if (a.startsWith('ecs ')) return { ok: true, code: 0, stdout: '{"TotalCount": 7}', stderr: '', error: null, timedOut: false, command: '' };
    if (a.startsWith('vpc ')) return { ok: true, code: 0, stdout: '{"TotalCount": 2}', stderr: '', error: null, timedOut: false, command: '' };
    return { ok: false, code: 2, stdout: '', stderr: 'not found', error: null, timedOut: false, command: '' };
  });
  const r = await def(stub, 'aliyun_discover').execute({});
  assert.equal(r.ok, true);
  assert.match(r.text, /2\/11 featured products enabled/);
  assert.match(r.text, /ecs \(云服务器 ECS\) — 7/);
  assert.match(r.text, /vpc \(专有网络 VPC\)/);
  assert.match(r.text, /NOT enabled: rds/);
});

test('discover: CLI missing everywhere -> not-installed', async () => {
  const stub = stubRun(async () => ({ ok: false, code: null, stdout: '', stderr: '', error: 'not-installed', timedOut: false, command: '' }));
  const r = await def(stub, 'aliyun_discover').execute({});
  assert.match(r.text, /^ERROR not-installed/);
});

test('recommend: curated groups with exact aliyun_run params (PascalCase API names)', async () => {
  const r = await def(okRun(), 'aliyun_recommend').execute({ product: 'ecs' });
  assert.equal(r.ok, true);
  assert.match(r.text, /日常巡检/);
  assert.match(r.text, /高危操作/);
  assert.match(r.text, /verb: "DescribeInstances"/);
  assert.match(r.text, /verb: "DeleteInstance"/);
  assert.match(r.text, /CURATED SUBSET/);
  assert.match(r.text, /aliyun_search/);
});

test('recommend: alias redis resolves to r-kvstore (real CLI code)', async () => {
  const r = await def(okRun(), 'aliyun_recommend').execute({ product: 'redis' });
  assert.equal(r.ok, true);
  assert.match(r.text, /r-kvstore/);
});

test('recommend: unknown product points at aliyun_products', async () => {
  const r = await def(okRun(), 'aliyun_recommend').execute({ product: 'zzz-not-a-product' });
  assert.match(r.text, /^ERROR bad-product/);
  assert.match(r.text, /aliyun_products/);
});

test('search: returns CLI API names with Chinese descriptions', async () => {
  clearCatalogCache();
  const stub = stubRun(async (argv) => {
    const a = argv.join(' ');
    if (a.includes('--help-search 欠费')) {
      return { ok: true, code: 0, stdout: JSON.stringify({ apis: [{ name: 'ReActivateInstances', description: '重新启动已欠费回收的实例' }] }), stderr: '', timedOut: false, error: null, command: a };
    }
    return { ok: true, code: 0, stdout: JSON.stringify({ apis: [] }), stderr: '', timedOut: false, error: null, command: a };
  });
  const r = await def(stub, 'aliyun_search').execute({ product: 'ecs', keyword: '欠费' });
  assert.equal(r.ok, true);
  assert.match(r.text, /ReActivateInstances/);
  assert.match(r.text, /欠费/);
  assert.match(r.text, /aliyun_params/);
});

test('search: no match returns ERROR no-result with a retry hint', async () => {
  clearCatalogCache();
  const stub = stubRun(async () => ({ ok: true, code: 0, stdout: JSON.stringify({ apis: [] }), stderr: '', timedOut: false, error: null, command: '' }));
  const r = await def(stub, 'aliyun_search').execute({ product: 'ecs', keyword: 'zzz-nothing' });
  assert.match(r.text, /^ERROR no-result/);
  assert.match(r.text, /broader keyword/);
});

test('params: lists parameter names, types and required flags', async () => {
  clearCatalogCache();
  const stub = stubRun(async (argv) => {
    const a = argv.join(' ');
    if (a.startsWith('ecs DescribeInstances')) {
      return { ok: true, code: 0, stdout: JSON.stringify({
        parameterSets: { camel: [
          { name: 'InstanceId', type: 'String', required: false, help: '实例 ID', example: 'i-xxx' },
          { name: 'PageSize', type: 'Integer', required: true, help: '每页数量', example: '10' },
        ] },
        examples: { camel: 'aliyun ecs DescribeInstances --PageSize 10' },
      }), stderr: '', timedOut: false, error: null, command: a };
    }
    return { ok: true, code: 0, stdout: '{}', stderr: '', timedOut: false, error: null, command: a };
  });
  const r = await def(stub, 'aliyun_params').execute({ product: 'ecs', api: 'DescribeInstances' });
  assert.equal(r.ok, true);
  assert.match(r.text, /--InstanceId/);
  assert.match(r.text, /REQUIRED/);
  assert.match(r.text, /example: aliyun ecs DescribeInstances/);
});

test('products: lists codes with Chinese names', async () => {
  clearCatalogCache();
  const stub = stubRun(async (argv) => {
    const a = argv.join(' ');
    if (a.startsWith('--help-all')) {
      return { ok: true, code: 0, stdout: JSON.stringify({ products: [
        { code: 'ecs', name: '云服务器 ECS' }, { code: 'r-kvstore', name: '云数据库 Tair' },
      ] }), stderr: '', timedOut: false, error: null, command: a };
    }
    return { ok: true, code: 0, stdout: '{}', stderr: '', timedOut: false, error: null, command: a };
  });
  const r = await def(stub, 'aliyun_products').execute({});
  assert.equal(r.ok, true);
  assert.match(r.text, /ecs\s+云服务器 ECS/);
  assert.match(r.text, /r-kvstore/);
});

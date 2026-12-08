// test/catalog.test.js — lib/catalog.js: JSON parsing, Chinese keyword
// search, text fallbacks for older CLIs, memory + disk caching.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  getAllProducts, getProductApis, getApiParams, getGlobalFlags,
  parseApiListText, parseParamsText, clearCatalogCache, resolveCacheDir,
} from '../lib/catalog.js';

// The catalog layer appends '--cli-output json', so the stub matches on a
// PREFIX of the argv string instead of the exact full command.
const stub = (map) => async (argv) => {
  const a = argv.join(' ');
  const key = Object.keys(map).find((k) => a.startsWith(k));
  if (key === undefined) throw new Error('stub: no match for ' + a);
  const r = map[key];
  return { ok: true, code: 0, stdout: typeof r === 'string' ? r : JSON.stringify(r), stderr: '', timedOut: false, error: null, command: a };
};

test('getAllProducts parses the product table', async () => {
  clearCatalogCache();
  const runImpl = stub({
    '--help-all': {
      products: [
        { code: 'ecs', name: '云服务器 ECS', commandStyles: ['camel', 'kebab'] },
        { code: 'alidns', name: '云解析', commandStyles: ['camel', 'kebab'] },
      ],
      globalFlags: [{ name: '--region', description: '指定地域', category: 'config' }],
    },
  });
  const r = await getAllProducts({ runImpl });
  assert.equal(r.count, 2);
  assert.equal(r.products[0].code, 'ecs');
  assert.equal(r.products[0].name, '云服务器 ECS');
});

test('getProductApis: full list and keyword search (Chinese) routes differently', async () => {
  clearCatalogCache();
  const seen = [];
  const runImpl = async (argv) => {
    seen.push(argv.join(' '));
    const a = argv.join(' ');
    if (a.includes('--help-search 欠费')) {
      return { ok: true, code: 0, stdout: JSON.stringify({ apis: [{ name: 'ReActivateInstances', description: '本接口用于重新启动一台已过期或欠费回收的按量付费ECS实例' }] }), stderr: '', timedOut: false, error: null, command: a };
    }
    return { ok: true, code: 0, stdout: JSON.stringify({ apis: [{ name: 'DescribeInstances', description: '查询实例列表' }], result: { shown: 1, total: 1 } }), stderr: '', timedOut: false, error: null, command: a };
  };
  const all = await getProductApis({ product: 'ecs', runImpl });
  assert.equal(all.apis[0].name, 'DescribeInstances');
  const found = await getProductApis({ product: 'ecs', keyword: '欠费', runImpl });
  assert.equal(found.apis[0].name, 'ReActivateInstances');
  assert.match(found.apis[0].description, /欠费/);
  assert.ok(seen.some((s) => s.includes('--help-search')));
});

test('getApiParams maps parameterSets.camel + official example', async () => {
  clearCatalogCache();
  const runImpl = stub({
    'ecs DescribeInstances --help': {
      api: { name: 'DescribeInstances' },
      parameterSets: {
        camel: [
          { name: 'InstanceId', type: 'String', required: false, help: '实例 ID', example: 'i-xxx' },
          { name: 'PageSize', type: 'Integer', required: true, help: '每页数量', example: '10' },
        ],
      },
      examples: { camel: 'aliyun ecs DescribeInstances --PageSize 10' },
    },
  });
  const r = await getApiParams({ product: 'ecs', api: 'DescribeInstances', runImpl });
  assert.equal(r.params.length, 2);
  assert.equal(r.params[1].required, true);
  assert.equal(r.params[0].example, 'i-xxx');
  assert.match(r.example, /--PageSize 10/);
});

test('getGlobalFlags exposes CLI global flags', async () => {
  clearCatalogCache();
  const runImpl = stub({ '--help-all': { globalFlags: [{ name: '--pager', description: '合并分页', category: 'query' }] } });
  const r = await getGlobalFlags({ runImpl });
  assert.equal(r.flags[0].name, '--pager');
});

test('text fallback: parseApiListText reads the Available API List section', () => {
  const text = [
    'Product: ecs (云服务器 ECS)',
    '',
    'Available API List:',
    '  ApplyAutoSnapshotPolicy        为一块或者多块云盘应用自动快照策略',
    '  CopySnapshot                   将一份标准快照从一个地域复制到另一个地域',
    '  DeleteSnapshot                 删除一份指定的快照',
    '',
    'Run aliyun ecs <ApiName> --help to get more information',
  ].join('\n');
  const apis = parseApiListText(text);
  assert.equal(apis.length, 3);
  assert.equal(apis[0].name, 'ApplyAutoSnapshotPolicy');
  assert.match(apis[0].description, /自动快照策略/);
});

test('text fallback: parseParamsText reads name/type/required', () => {
  const text = [
    'Product: ecs (云服务器 ECS)',
    '',
    'Parameters:',
    '  --InstanceId  String  Optional',
    '  --PageSize    Integer  Required',
    '',
  ].join('\n');
  const params = parseParamsText(text);
  assert.equal(params.length, 2);
  assert.equal(params[0].name, 'InstanceId');
  assert.equal(params[0].type, 'String');
  assert.equal(params[1].required, true);
});

test('non-JSON output falls back to text parsing instead of crashing', async () => {
  clearCatalogCache();
  const runImpl = stub({ 'ecs --help-all': 'Product: ecs\n\nAvailable API List:\n  DescribeInstances  查询实例列表\n' });
  const r = await getProductApis({ product: 'ecs', runImpl });
  assert.equal(r.apis.length, 1);
  assert.equal(r.apis[0].name, 'DescribeInstances');
});

test('memory cache: second call does not re-run the CLI', async () => {
  clearCatalogCache();
  let calls = 0;
  const runImpl = async () => {
    calls++;
    return { ok: true, code: 0, stdout: JSON.stringify({ apis: [{ name: 'X', description: '' }] }), stderr: '', timedOut: false, error: null, command: '' };
  };
  await getProductApis({ product: 'ecs', runImpl });
  await getProductApis({ product: 'ecs', runImpl });
  assert.equal(calls, 1);
});

test('disk cache: writes atomically and survives a fresh memory cache', async () => {
  clearCatalogCache();
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-aliyun-catalog-'));
  let calls = 0;
  const runImpl = async () => {
    calls++;
    return { ok: true, code: 0, stdout: JSON.stringify({ apis: [{ name: 'CachedApi', description: '' }] }), stderr: '', timedOut: false, error: null, command: '' };
  };
  await getProductApis({ product: 'ecs', runImpl, cacheDir: dir });
  assert.equal(calls, 1);
  clearCatalogCache();
  const again = await getProductApis({ product: 'ecs', runImpl, cacheDir: dir });
  assert.equal(again.apis[0].name, 'CachedApi');
  assert.equal(calls, 1, 'disk cache must serve the second call');
  const files = await fs.readdir(path.join(dir, 'catalog'));
  assert.ok(files.some((f) => f.startsWith('apis_ecs')), 'cache file written');
});

test('resolveCacheDir prefers explicit config, then profile dirs', () => {
  assert.match(resolveCacheDir('D:/tmp/x'), /tmp/);
  assert.ok(resolveCacheDir('').length > 0);
});

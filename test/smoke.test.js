// test/smoke.test.js — package surface: bundle file list, skill marker,
// tool name uniqueness, entry importability.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { buildToolDefs } from '../lib/tools.js';
import { FEATURED, FEATURED_RECIPES, recipeGroups } from '../lib/products.js';

test('package.json files field covers runtime + skill + locale', async () => {
  const pkg = JSON.parse(await fs.readFile(new URL('../package.json', import.meta.url), 'utf8'));
  for (const need of ['index.js', 'lib/', 'skill/', 'cordis.patch.yml', 'locale/*.json', 'icon.svg']) {
    assert.ok(pkg.files.includes(need), 'files must include ' + need);
  }
  assert.equal(pkg.type, 'module');
  assert.equal(pkg.main, 'index.js');
});

test('SKILL.md has frontmatter name + managed marker as last line', async () => {
  const text = await fs.readFile(new URL('../skill/SKILL.md', import.meta.url), 'utf8');
  assert.match(text, /^---\r?\nname: aliyun-ops/);
  assert.match(text, /<!-- dsh-aliyun-managed:[^>]*-->/);
  const lines = text.trimEnd().split('\n');
  assert.match(lines[lines.length - 1], /dsh-aliyun-managed:/);
});

test('tool defs have unique names and required fields', () => {
  const defs = buildToolDefs({ cfg: {}, runImpl: async () => ({ ok: false, code: null, stdout: '', stderr: '', error: 'not-installed', timedOut: false, command: '' }) });
  const names = defs.map((d) => d.name);
  assert.equal(new Set(names).size, names.length);
  for (const d of defs) {
    assert.equal(typeof d.description, 'string');
    assert.ok(d.description.length > 20, d.name + ' needs a real description');
    assert.equal(d.parameters.type, 'object');
    assert.equal(typeof d.execute, 'function');
    assert.ok(d.output?.render, d.name + ' needs output.render');
  }
});

test('every featured product has curated shortcuts with consistent risk labels', () => {
  for (const p of FEATURED) {
    const groups = recipeGroups(p.code);
    // probe-only products (ossadmin) intentionally have no shortcuts
    if (!groups) {
      assert.ok(!FEATURED_RECIPES[p.code], p.code + ' has no recipes when no groups');
      continue;
    }
    const total = Object.values(groups.groups).reduce((n, g) => n + g.items.length, 0);
    assert.ok(total >= 3, p.code + ' has at least 3 shortcuts');
    for (const item of FEATURED_RECIPES[p.code]) {
      assert.equal(item.product, p.code, 'recipe product consistency');
      assert.ok(['read', 'write', 'guarded'].includes(item.risk), 'risk label');
      assert.match(item.verb, /^[A-Za-z][A-Za-z0-9]*$/, 'API names are PascalCase as the CLI reports them');
    }
  }
});

test('featured product codes use the real CLI codes (v1 had kvstore/dns wrong)', () => {
  const codes = FEATURED.map((p) => p.code);
  assert.ok(codes.includes('r-kvstore'), 'redis code is r-kvstore');
  assert.ok(codes.includes('alidns'), 'dns code is alidns');
  assert.ok(!codes.includes('kvstore'), 'kvstore is not a CLI product code');
  assert.ok(!codes.includes('dns'), 'dns is not a CLI product code');
});

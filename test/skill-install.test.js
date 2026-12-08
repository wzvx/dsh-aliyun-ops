// test/skill-install.test.js — syncSkill contract matrix (managed install).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { syncSkill } from '../lib/skill-install.js';

const MARKER = (v) => `<!-- dsh-aliyun-managed:${v} -->`;
const SRC_TEXT = [
  '---',
  'name: aliyun-ops',
  'description: test fixture skill.',
  '---',
  '',
  '# Body',
  '',
  'Instructions.',
  '',
  MARKER('0.1.0'),
  '',
].join('\n');

async function mkTmp() {
  return fs.mkdtemp(path.join(os.tmpdir(), 'dsh-aliyun-skill-'));
}
async function makeSrc(dir, version = '0.1.0') {
  const p = path.join(dir, 'src-SKILL.md');
  await fs.writeFile(p, SRC_TEXT.replace(MARKER('0.1.0'), MARKER(version)), 'utf8');
  return p;
}
const DST_FILE = (dstDir) => path.join(dstDir, 'aliyun-ops', 'SKILL.md');

test('fresh install writes dst with content', async () => {
  const tmp = await mkTmp();
  const src = await makeSrc(tmp);
  const dst = path.join(tmp, 'skills');
  const r = await syncSkill({ srcFile: src, dstDir: dst, version: '0.1.0' });
  assert.equal(r, 'installed');
  const text = await fs.readFile(DST_FILE(dst), 'utf8');
  assert.match(text, /# Body/);
});

test('version bump re-sync overwrites as updated', async () => {
  const tmp = await mkTmp();
  const dst = path.join(tmp, 'skills');
  const s1 = await syncSkill({ srcFile: await makeSrc(tmp, '0.1.0'), dstDir: dst, version: '0.1.0' });
  assert.equal(s1, 'installed');
  const s2 = await syncSkill({ srcFile: await makeSrc(tmp, '0.2.0'), dstDir: dst, version: '0.2.0' });
  assert.equal(s2, 'updated');
  const text = await fs.readFile(DST_FILE(dst), 'utf8');
  assert.match(text, /managed:0\.2\.0/);
});

test('re-sync of our own installed file is NOT misclassified as foreign', async () => {
  const tmp = await mkTmp();
  const dst = path.join(tmp, 'skills');
  const src = await makeSrc(tmp, '0.1.0');
  await syncSkill({ srcFile: src, dstDir: dst, version: '0.1.0' });
  const r = await syncSkill({ srcFile: src, dstDir: dst, version: '0.1.0' });
  assert.equal(r, 'updated');
});

test('foreign file (no marker) is skipped and untouched', async () => {
  const tmp = await mkTmp();
  const dst = path.join(tmp, 'skills');
  await fs.mkdir(path.dirname(DST_FILE(dst)), { recursive: true });
  await fs.writeFile(DST_FILE(dst), '---\nname: aliyun-ops\n---\n\nmine\n', 'utf8');
  const logs = [];
  const r = await syncSkill({ srcFile: await makeSrc(tmp), dstDir: dst, version: '0.1.0', log: (m) => logs.push(m) });
  assert.equal(r, 'skipped-foreign');
  const text = await fs.readFile(DST_FILE(dst), 'utf8');
  assert.match(text, /mine/);
  assert.equal(logs.length, 1);
});

test('missing src / missing marker / bad frontmatter -> failed, never throws', async () => {
  const tmp = await mkTmp();
  assert.match(await syncSkill({ srcFile: path.join(tmp, 'nope.md'), dstDir: tmp, version: '0.1.0' }), /^failed:/);
  const noMarker = path.join(tmp, 'nomarker.md');
  await fs.writeFile(noMarker, '---\nname: aliyun-ops\n---\nbody\n', 'utf8');
  assert.match(await syncSkill({ srcFile: noMarker, dstDir: tmp, version: '0.1.0' }), /^failed:.*marker/);
  const badName = path.join(tmp, 'badname.md');
  await fs.writeFile(badName, '---\nname: ../evil\n---\n' + MARKER('0.1.0') + '\n', 'utf8');
  assert.match(await syncSkill({ srcFile: badName, dstDir: tmp, version: '0.1.0' }), /^failed:.*frontmatter|skipped|installed/);
  assert.equal(await syncSkill({ srcFile: '', dstDir: tmp, version: '0.1.0' }), 'failed:syncSkill requires srcFile, dstDir and version');
});

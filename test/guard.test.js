// test/guard.test.js — lib/guard.js inspectCommand: the safety matrix.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  inspectCommand, DESTRUCTIVE_PREFIXES, READ_PREFIXES, FORBIDDEN_PRODUCTS,
} from '../lib/guard.js';

test('read verbs are allowed in readOnly mode', () => {
  for (const verb of ['describe-instances', 'list-buckets', 'get-123']) {
    const r = inspectCommand({ product: 'ecs', verb, readOnly: true });
    assert.ok(r.allowed, verb);
    assert.equal(r.kind, 'read');
  }
});

test('write verbs are rejected in readOnly mode', () => {
  const r = inspectCommand({ product: 'ecs', verb: 'run-command', readOnly: true });
  assert.equal(r.allowed, false);
  assert.equal(r.code, 'guarded');
});

test('destructive verbs are guarded and confirmable outside readOnly', () => {
  for (const prefix of DESTRUCTIVE_PREFIXES.slice(0, 8)) {
    const r = inspectCommand({ product: 'ecs', verb: prefix + '-something' });
    assert.equal(r.allowed, false, prefix);
    assert.equal(r.code, 'guarded');
    assert.equal(r.confirmable, true);
  }
});

test('destructive verbs have NO confirm escape in readOnly mode', () => {
  const r = inspectCommand({ product: 'ecs', verb: 'delete-instance', readOnly: true });
  assert.equal(r.allowed, false);
  assert.equal(r.code, 'guarded');
  assert.equal(r.confirmable, undefined);
});

test('configure/utils products are forbidden outright', () => {
  for (const p of FORBIDDEN_PRODUCTS) {
    const r = inspectCommand({ product: p, verb: 'show' });
    assert.equal(r.allowed, false);
    assert.equal(r.code, 'forbidden');
  }
});

test('bad product/verb shapes are bad-args', () => {
  assert.equal(inspectCommand({ product: '', verb: 'get' }).code, 'bad-args');
  assert.equal(inspectCommand({ product: '../evil', verb: 'get' }).code, 'bad-args');
  assert.equal(inspectCommand({ product: 'ecs', verb: '' }).code, 'bad-args');
  assert.equal(inspectCommand({ product: 'ecs', verb: 'get; rm -rf' }).code, 'bad-args');
  assert.equal(inspectCommand({ product: 'a'.repeat(41), verb: 'get' }).code, 'bad-args');
  assert.equal(inspectCommand({ product: 'ecs', verb: 'v'.repeat(65) }).code, 'bad-args');
});

test('args must be scalar strings/numbers/booleans, no control chars', () => {
  assert.equal(inspectCommand({ product: 'ecs', verb: 'get', args: [['nested']] }).code, 'bad-args');
  assert.equal(inspectCommand({ product: 'ecs', verb: 'get', args: ['ok', 'bad\nvalue'] }).code, 'bad-args');
  assert.equal(inspectCommand({ product: 'ecs', verb: 'get', args: ['--instance-id', 'i-123', 42, true] }).allowed, true);
  assert.equal(inspectCommand({ product: 'ecs', verb: 'get', args: ['x'.repeat(513)] }).code, 'bad-args');
  assert.equal(inspectCommand({ product: 'ecs', verb: 'get', args: ['y'.repeat(4200), 'y'.repeat(4200)] }).code, 'bad-args');
});

test('extraBlockedVerbs extend the guard list (normalized)', () => {
  const r = inspectCommand({ product: 'ecs', verb: 'My_Custom_Verb', extraBlockedVerbs: ['my_custom'] });
  assert.equal(r.allowed, false);
  assert.equal(r.code, 'guarded');
});

test('verb normalization keeps the CLI spelling but compares case-insensitively', () => {
  const r = inspectCommand({ product: 'ECS', verb: 'Describe_Instances' });
  assert.ok(r.allowed);
  // the ORIGINAL spelling is preserved (it is what the CLI expects)
  assert.equal(r.verb, 'Describe_Instances');
  assert.equal(r.normalized, 'describeinstances');
  assert.equal(r.kind, 'read');
});

test('PascalCase destructive verbs are caught (v1 gap: kebab-only matching)', () => {
  // v1 matched kebab prefixes only, so 'DeleteInstance' slipped through.
  for (const verb of ['DeleteInstance', 'DeleteDBInstance', 'ReleaseInstance', 'RemoveBucket', 'TerminateInstance']) {
    const r = inspectCommand({ product: 'ecs', verb });
    assert.equal(r.allowed, false, verb);
    assert.equal(r.code, 'guarded', verb);
    assert.equal(r.confirmable, true, verb);
  }
});

test('PascalCase read verbs are classified as read', () => {
  for (const verb of ['DescribeInstances', 'ListUsers', 'GetProject']) {
    const r = inspectCommand({ product: 'ecs', verb });
    assert.equal(r.kind, 'read', verb);
  }
});

test('READ_PREFIXES all classify as read', () => {
  for (const p of READ_PREFIXES) {
    const r = inspectCommand({ product: 'ecs', verb: p + '-x' });
    assert.ok(r.allowed, p);
    assert.equal(r.kind, 'read');
  }
});

test('normalizeVerb collapses case and separators for comparison only', async () => {
  const { normalizeVerb } = await import('../lib/guard.js');
  assert.equal(normalizeVerb('DescribeInstances'), 'describeinstances');
  assert.equal(normalizeVerb('describe-instances'), 'describeinstances');
  assert.equal(normalizeVerb('Delete_Instance'), 'deleteinstance');
});

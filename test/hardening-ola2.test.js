import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { isValidId } from '../src/sandbox.js';
import { baseline, check } from '../src/guard.js';
import { buildOpenCodePluginSource, validateOpenCodePluginSource } from '../src/autoconfig.js';
import { buildRefuterPrompt, buildFixBrief } from '../src/review.js';
import { recommend } from '../src/bootstrap.js';

function tmp(prefix = 'cb-ola2-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test('hardening-ola2: isValidId rechaza nombres reservados de Windows', () => {
  for (const bad of ['CON', 'con', 'PRN', 'AUX', 'NUL', 'COM1', 'LPT9', 'nul.txt', 'abc.', 'abc ']) {
    assert.equal(isValidId(bad), false, `debio rechazar ${JSON.stringify(bad)}`);
  }
  assert.equal(isValidId('feat-cache_1.0'), true);
});

test('hardening-ola2: guard no reporta falso drift en directorios opcionales ausentes', () => {
  const dir = tmp();
  fs.writeFileSync(path.join(dir, 'AGENTS.md'), '# ok\n', 'utf8');
  baseline(dir);
  const res = check(dir);
  assert.equal(res.status, 'ok');
  assert.equal(res.drifts.length, 0);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('hardening-ola2: plugin v2 conserva contrato valido y expone comando unico /contextbase', () => {
  const src = buildOpenCodePluginSource();
  const checkRes = validateOpenCodePluginSource(src);
  assert.equal(checkRes.ok, true, checkRes.problems.join(', '));
  assert.ok(src.includes('ctx.session.hook("compaction"'));
  assert.ok(src.includes('ctx.command.transform'));
  assert.ok(src.includes('name: "contextbase"'));
  assert.equal(src.includes('name: "cb-lean"'), false);
  assert.equal(src.includes('name: "cb-sdd"'), false);
  assert.equal(src.includes('name: "cb-doctor"'), false);
  assert.ok(src.includes('checkSecretPath'));
  assert.doesNotMatch(src, /^\s*effect\s*:/m);
});

test('hardening-ola2: review incluye Refuter/Fix y bootstrap recomienda contextbase-native', () => {
  assert.match(buildRefuterPrompt(['BUG en auth.js:12']), /corroborated/);
  assert.match(buildFixBrief('Hallazgo corroborado'), /Lean/);
  const rec = recommend('OpenCode');
  assert.ok(rec.includes('contextbase-native'));
  assert.equal(rec.includes('gentle-ai'), false);
});

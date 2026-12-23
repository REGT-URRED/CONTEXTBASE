import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  getLeanMode,
  setLeanMode,
  resolveEffectiveLeanMode,
  buildLeanInstructions,
  buildCodebaseMap,
  refreshCodebaseMap,
  scanDebt,
  renderDebt,
  auditCodebase,
} from '../src/lean.js';

function tmp(prefix = 'cb-lean-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test('lean: modos auto|lite|full|ultra|off, persistencia y resolucion adaptativa', () => {
  const dir = tmp();
  const home = tmp('cb-lean-home-');
  assert.equal(getLeanMode(dir, { homeDir: home }), 'auto');

  setLeanMode(dir, 'ultra', { homeDir: home });
  assert.equal(getLeanMode(dir, { homeDir: home }), 'ultra');

  assert.equal(buildLeanInstructions('off'), '');
  const ultraText = buildLeanInstructions('ultra');
  assert.match(ultraText, /Escalera de decision/);
  assert.match(ultraText, /Nivel ultra/);

  setLeanMode(dir, 'auto', { homeDir: home });
  const r = resolveEffectiveLeanMode(dir, {
    homeDir: home,
    taskText: 'necesito una abstraccion con plugin system completo',
    specialists: ['microservices'],
  });
  assert.equal(r.effective, 'ultra');
  assert.match(r.boundaryNote, /fronteras/);

  assert.throws(() => setLeanMode(dir, 'invalido', { homeDir: home }), /CB_USAGE/);

  fs.rmSync(dir, { recursive: true, force: true });
  fs.rmSync(home, { recursive: true, force: true });
});

test('lean: buildCodebaseMap multi-lenguaje sin git y cache en archivo', () => {
  const dir = tmp();
  fs.mkdirSync(path.join(dir, 'src', 'utils'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'py'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'go'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'src', 'utils', 'math.js'), 'export function sumValues(a, b) { return a + b; }\n');
  fs.writeFileSync(path.join(dir, 'py', 'svc.py'), 'def process_order(x):\n    return x\n');
  fs.writeFileSync(path.join(dir, 'go', 'main.go'), 'package main\nfunc StartServer() {}\n');

  const map = buildCodebaseMap(dir, { budget: 1500 });
  assert.match(map, /sumValues/);
  assert.match(map, /process_order/);
  assert.match(map, /StartServer/);

  const first = refreshCodebaseMap(dir);
  assert.equal(first.updated, true);
  const second = refreshCodebaseMap(dir);
  assert.equal(second.updated, false);

  fs.rmSync(dir, { recursive: true, force: true });
});

test('lean: scanDebt detecta shortcut y ponytail y marca no-trigger', () => {
  const dir = tmp();
  fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
  fs.writeFileSync(
    path.join(dir, 'src', 'a.js'),
    [
      '// shortcut: regex simple, cambiar a parser si hay anidamiento',
      '// ponytail: sin cache todavia',
    ].join('\n') + '\n'
  );
  const res = scanDebt(dir, { save: true });
  assert.equal(res.total, 2);
  assert.equal(res.noTrigger, 1);
  assert.ok(fs.existsSync(path.join(dir, 'contextbase', 'debt.md')));
  assert.match(renderDebt(res), /no-trigger/);

  fs.rmSync(dir, { recursive: true, force: true });
});

test('lean: auditCodebase detecta eval y dependencias sin uso', () => {
  const dir = tmp();
  fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'x', dependencies: { 'unused-pkg': '^1.0.0' } }));
  fs.writeFileSync(path.join(dir, 'src', 'bad.js'), 'export function run(x) { return eval(x); }\n');

  const aud = auditCodebase(dir);
  assert.equal(aud.verdict, 'FIX_FIRST');
  assert.ok(aud.mustFix.some((m) => m.detail.includes('eval')));
  assert.ok(aud.shouldFix.some((s) => s.detail.includes('unused-pkg')));

  fs.rmSync(dir, { recursive: true, force: true });
});

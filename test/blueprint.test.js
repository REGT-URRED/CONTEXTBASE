import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  createBlueprint,
  getActiveBlueprint,
  assertPhaseAllowed,
  gatePhase,
  advanceBlueprintPhase,
  recordBehaviorBaseline,
  verifyBehaviorBaseline,
} from '../src/blueprint.js';
import { memorySearch } from '../src/memory.js';

const BIN = fileURLToPath(new URL('../bin/contextbase.js', import.meta.url));

function tmp(prefix = 'cb-bp-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function runCli(cwd, args) {
  try {
    const stdout = execFileSync(process.execPath, [BIN, ...args], {
      cwd,
      encoding: 'utf8',
      windowsHide: true,
      timeout: 10000,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return { status: 0, stdout, stderr: '' };
  } catch (err) {
    return {
      status: typeof err.status === 'number' ? err.status : 1,
      stdout: String(err.stdout || ''),
      stderr: String(err.stderr || ''),
    };
  }
}

test('blueprint: multi-dueños con fronteras disjuntas y fases estrictas', () => {
  const dir = tmp('cb-bp-multi-');
  try {
    const bp = createBlueprint(dir, {
      id: 'plataforma-hospital',
      goal: 'construir plataforma de hospital con backend api, frontend dashboard, database sql y docker deploy',
      provisionCrew: true,
    });
    assert.equal(bp.organization.topology, 'multi-owner-web');
    assert.ok(bp.organization.owners.length >= 2);

    // Fronteras estrictamente disjuntas
    const seen = new Set();
    for (const owner of bp.organization.owners) {
      for (const pat of owner.ownershipBoundary) {
        const key = pat.toLowerCase();
        assert.equal(seen.has(key), false, `frontera duplicada: ${pat}`);
        seen.add(key);
      }
    }

    // Greenfield completo -> 6 fases estrictas
    assert.deepEqual(
      bp.phases.map((p) => p.id),
      ['terreno', 'planos', 'cimientos', 'estructura', 'instalaciones', 'acabados']
    );
    assert.equal(bp.phases[0].status, 'active');
    assert.ok(bp.phases.slice(1).every((p) => p.status === 'locked'));

    // Control negativo: prohibido saltar de terreno a acabados o cimientos
    assert.throws(() => assertPhaseAllowed(bp, 'acabados'), /CB_PHASE_ORDER/);
    assert.throws(() => gatePhase(dir, bp.id, 'cimientos', { evidence: ['x'] }), /CB_PHASE_ORDER/);
    assert.throws(() => advanceBlueprintPhase(dir, bp.id, { phase: 'estructura', evidence: ['x'] }), /CB_PHASE_ORDER/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('blueprint: progresión micro secuencial completa con contratos y promoción a memoria', () => {
  const dir = tmp('cb-bp-flow-');
  try {
    fs.writeFileSync(path.join(dir, 'index.js'), 'export const answer = 42;\n');
    fs.mkdirSync(path.join(dir, 'test'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'test/index.test.js'), 'import assert from "node:assert/strict"; assert.equal(42, 42); assert.throws(() => { throw new Error("invalid"); });\n');

    const bp = createBlueprint(dir, { id: 'ajuste-rapido', goal: 'ajustar constante' });
    assert.equal(bp.phases.length, 3);
    assert.deepEqual(bp.phases.map((p) => p.id), ['terreno', 'construccion', 'verificacion-acabados']);

    // Sin evidencia no pasa compuerta
    const denied = advanceBlueprintPhase(dir, bp.id);
    assert.equal(denied.advanced, false);
    assert.equal(denied.currentPhase, 'terreno');

    // Grabar contrato conductual válido
    recordBehaviorBaseline(dir, bp.id, {
      contracts: [{ id: 'C-1', name: 'Respuesta estable', requires: ['index.js'], ensures: ['exporta answer=42'], invariants: ['sin eval'] }],
      cases: [{ id: 'BC-1', description: 'Exporta answer', file: 'index.js', mustContain: ['answer = 42'], mustNotContain: ['eval('] }],
    });
    assert.equal(verifyBehaviorBaseline(dir, bp.id).ok, true);

    // Fase 1: terreno
    const s1 = advanceBlueprintPhase(dir, bp.id, { evidence: ['inspección REA lista'] });
    assert.equal(s1.advanced, true);
    assert.equal(s1.currentPhase, 'construccion');

    // Fase 2: construccion
    const s2 = advanceBlueprintPhase(dir, bp.id, { artifacts: ['index.js'] });
    assert.equal(s2.advanced, true);
    assert.equal(s2.currentPhase, 'verificacion-acabados');

    // Romper contrato -> compuerta de verificacion-acabados debe bloquear
    fs.writeFileSync(path.join(dir, 'index.js'), 'export const answer = 0;\n');
    const brokenGate = advanceBlueprintPhase(dir, bp.id, { evidence: ['pruebas'] });
    assert.equal(brokenGate.advanced, false);
    assert.ok(brokenGate.gate.blockers.some((b) => b.includes('contracts.json')));

    // Restaurar contrato -> cerrar obra y promover a memoria
    fs.writeFileSync(path.join(dir, 'index.js'), 'export const answer = 42;\n');
    const s3 = advanceBlueprintPhase(dir, bp.id, { evidence: ['suite verde'], files: ['index.js'], runEgm: true });
    assert.equal(s3.advanced, true);
    assert.equal(s3.completed, true);
    assert.equal(getActiveBlueprint(dir, bp.id).status, 'completed');

    const mem = memorySearch(dir, { query: 'ajuste-rapido' });
    assert.ok(mem.results.length >= 1);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('blueprint: seguridad (CB_PATH_ESCAPE, CB_HOME_GUARD) y CLI exit codes 0/1/2', () => {
  const dir = tmp('cb-bp-sec-');
  try {
    assert.throws(() => createBlueprint(dir, { id: '../escape', goal: 'hack' }), /CB_PATH_ESCAPE/);
    assert.throws(() => createBlueprint(os.homedir(), { id: 'en-home', goal: 'no' }), /CB_HOME_GUARD/);

    const badUsage = runCli(dir, ['blueprint', 'plan']);
    assert.equal(badUsage.status, 2);

    const created = runCli(dir, ['blueprint', 'plan', '--id', 'cli-obra', '--goal', 'construir api cli', '--json']);
    assert.equal(created.status, 0);
    assert.equal(JSON.parse(created.stdout).id, 'cli-obra');

    const jump = runCli(dir, ['blueprint', 'advance', '--id', 'cli-obra', '--phase', 'acabados', '--evidence', 'x']);
    assert.equal(jump.status, 1);
    assert.ok(jump.stderr.includes('CB_PHASE_ORDER'));

    const pipe = runCli(dir, ['adapt', 'pipeline', '--goal', 'construir api cli']);
    assert.equal(pipe.status, 0);
    assert.ok(JSON.parse(pipe.stdout).blueprint);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

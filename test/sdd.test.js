import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  classifyComplexity,
  createChange,
  getChangeStatus,
  listChanges,
  buildPhasePrompt,
  advancePhase,
  verifyChange,
  archiveChange,
} from '../src/sdd.js';
import { memoryGet } from '../src/memory.js';

function tmp(prefix = 'cb-sdd-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test('sdd: clasificacion adaptativa trivial|standard|complex|parallel', () => {
  const dir = tmp();
  assert.equal(classifyComplexity(dir, 'corregir typo en readme').complexity, 'trivial');
  assert.equal(classifyComplexity(dir, 'crear endpoint de usuarios').complexity, 'standard');
  assert.equal(classifyComplexity(dir, 'rediseno de arquitectura completa del motor de autenticacion').complexity, 'complex');
  assert.equal(classifyComplexity(dir, 'implementar api y ui en paralelo con microservicios').complexity, 'parallel');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('sdd: ciclo completo create -> phase -> advance -> verify -> archive', async () => {
  const dir = tmp();
  fs.mkdirSync(path.join(dir, 'contextbase'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'contextbase', 'changelog.md'), '# Changelog\n\n## Cambios Realizados\n');
  fs.writeFileSync(path.join(dir, 'AGENTS.md'), '# Rules\n');

  const created = createChange(dir, {
    slug: 'feat-cache',
    goal: 'implementar cache local para consultas',
    complexity: 'standard',
  });
  assert.deepEqual(created.phases, ['spec', 'tasks', 'apply', 'verify']);

  // No permite saltar orden sin force
  assert.throws(() => advancePhase(dir, 'feat-cache', { phase: 'apply', status: 'done' }), /CB_SDD_ORDER/);

  const prompt = buildPhasePrompt(dir, 'feat-cache', 'spec');
  assert.match(prompt.prompt, /Disciplina Lean/);

  advancePhase(dir, 'feat-cache', { phase: 'spec', status: 'done', content: '# Spec cache\nCriterio: hit < 5ms.' });
  advancePhase(dir, 'feat-cache', { phase: 'tasks', status: 'done', content: '# Tareas\n- [x] Implementar cache' });
  advancePhase(dir, 'feat-cache', { phase: 'apply', status: 'done', content: '# Aplicado\nCache en memoria.' });

  const ver = await verifyChange(dir, 'feat-cache');
  assert.equal(ver.verdict, 'PASS');

  const st = getChangeStatus(dir, 'feat-cache');
  assert.equal(st.progress.verify.status, 'done');

  const arch = archiveChange(dir, 'feat-cache');
  assert.ok(fs.existsSync(path.join(dir, arch.archivedTo, 'state.json')));
  assert.equal(listChanges(dir).active.length, 0);
  assert.equal(listChanges(dir).archived.length, 1);

  const mem = memoryGet(dir, { topic_key: 'sdd/feat-cache' });
  assert.ok(mem);
  assert.equal(mem.type, 'architecture');

  assert.throws(() => createChange(dir, { slug: 'CON', goal: 'invalido' }), /CB_PATH_ESCAPE/);
  fs.rmSync(dir, { recursive: true, force: true });
});

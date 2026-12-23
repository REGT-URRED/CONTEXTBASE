import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { cbError, withLock, writeAtomic } from './fsutil.js';
import { requireId, resolveInside } from './sandbox.js';
import { buildCodebaseMap, buildLeanInstructions, auditCodebase, resolveEffectiveLeanMode } from './lean.js';
import { memorySave, memorySearch } from './memory.js';
import { detectSpecialistNeeds } from './specialists.js';
import { check as guardCheck } from './guard.js';
import * as slop from './slop.js';
import { egmReview } from './egm.js';
import { appendEntry } from './changelog.js';

export const SDD_DIR = path.join('contextbase', 'changes');
export const SDD_ARCHIVE_DIR = path.join('contextbase', 'changes', 'archive');

const PHASE_FILES = {
  explore: 'explore.md',
  propose: 'proposal.md',
  spec: 'spec.md',
  design: 'design.md',
  tasks: 'tasks.md',
  apply: 'apply.md',
  verify: 'verify.md',
  archive: 'archive.md',
};

const PHASE_DEPS = {
  explore: [],
  propose: ['explore'],
  spec: ['propose'],
  design: ['spec'],
  tasks: ['spec', 'design'],
  apply: ['tasks'],
  verify: ['apply'],
  archive: ['verify'],
};

const PHASE_SETS = {
  trivial: ['apply', 'verify'],
  standard: ['spec', 'tasks', 'apply', 'verify'],
  complex: ['explore', 'propose', 'spec', 'design', 'tasks', 'apply', 'verify', 'archive'],
  parallel: ['explore', 'propose', 'spec', 'design', 'tasks', 'apply', 'verify', 'archive'],
};

function isHomeDir(dir) {
  try {
    const root = path.resolve(dir);
    const home = path.resolve(os.homedir());
    return process.platform === 'win32' ? root.toLowerCase() === home.toLowerCase() : root === home;
  } catch {
    return false;
  }
}

function changeDir(projectDir, slug, op = 'sdd') {
  const safeSlug = requireId(slug, op, 'slug de cambio SDD');
  const base = path.join(path.resolve(projectDir || process.cwd()), SDD_DIR);
  return resolveInside(base, safeSlug, { op, what: 'slug de cambio SDD' });
}

function stateFile(dir) {
  return path.join(dir, 'state.json');
}

function readChangeState(dir) {
  const file = stateFile(dir);
  if (!fs.existsSync(file)) return null;
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    throw cbError('CB_STATE_CORRUPT', 'sdd.readState', file, 'state.json del cambio SDD no es JSON valido.');
  }
}

function writeChangeState(dir, state) {
  fs.mkdirSync(dir, { recursive: true });
  writeAtomic(stateFile(dir), JSON.stringify(state, null, 2) + '\n');
}

function nextPendingPhase(state) {
  for (const phase of state.phases || []) {
    const info = state.progress && state.progress[phase];
    if (!info || info.status !== 'done') return phase;
  }
  return null;
}

/**
 * Clasifica automaticamente la complejidad de cualquier tarea para aplicar
 * cero burocracia en cambios pequenos y rigor SDD/Telarana en cambios grandes.
 */
export function classifyComplexity(projectDir = process.cwd(), goal = '') {
  const text = String(goal || '').trim();
  const low = text.toLowerCase();
  const parallelSignal = /\b(paralel|multi-?modulo|varios modulos|frontend y backend|api y ui|microservicios|swarm|telarana|spiders|simultane|en paralelo)\b/i.test(low);
  const complexSignal = /\b(arquitectura|migra|reescrib|sistema completo|motor|protocolo|autenticacion|seguridad integral|esquema|refactorizacion mayor|nuevo modulo|multi-archivo)\b/i.test(low);
  const trivialSignal = /\b(typo|errata|renombr|comentario|readme|texto|copy|ajuste menor|una linea|one-line|color|css menor|hotfix puntual)\b/i.test(low);

  let complexity = 'standard';
  let suggestedSpiders = 1;
  let rationale = 'Cambio estandar: requiere especificacion breve, tareas, ejecucion y verificacion.';

  if (parallelSignal) {
    complexity = 'parallel';
    suggestedSpiders = 3;
    rationale = 'Objetivo multi-modulo/paralelo: ciclo SDD completo con ejecucion aislada en Telarana.';
  } else if (complexSignal || text.length > 260) {
    complexity = 'complex';
    suggestedSpiders = 2;
    rationale = 'Cambio complejo o arquitectonico: requiere exploracion, propuesta, spec, diseno, tareas, verificacion y archivo.';
  } else if (trivialSignal || (text.length > 0 && text.length < 60 && !/\b(nuevo|crear|implementar|integrar|api|db|schema)\b/i.test(low))) {
    complexity = 'trivial';
    suggestedSpiders = 1;
    rationale = 'Cambio puntual: ejecucion directa y verificacion sin documentos intermedios.';
  }

  let specialistCount = 0;
  try {
    specialistCount = detectSpecialistNeeds(projectDir).needs.length;
  } catch {}
  if (complexity === 'parallel' && specialistCount >= 3) suggestedSpiders = Math.min(4, specialistCount);

  const lean = resolveEffectiveLeanMode(projectDir, { taskText: text });
  return {
    goal: text,
    complexity,
    phases: [...PHASE_SETS[complexity]],
    recommendedLeanMode: lean.effective,
    suggestedSpiders,
    rationale,
  };
}

/**
 * Crea un cambio SDD en contextbase/changes/<slug>/ con su DAG de fases.
 */
export function createChange(projectDir = process.cwd(), params = {}) {
  const root = path.resolve(projectDir || process.cwd());
  if (isHomeDir(root)) {
    throw cbError('CB_HOME_GUARD', 'sdd.createChange', root, 'no se crean cambios SDD dentro del directorio personal.');
  }
  const goal = String((params && params.goal) || '').trim();
  if (!goal) {
    throw cbError('CB_USAGE', 'sdd.createChange', root, 'goal es obligatorio para crear un cambio SDD.');
  }
  const slug = requireId(String(params.slug || '').trim(), 'sdd.createChange', 'slug');
  const dir = changeDir(root, slug, 'sdd.createChange');
  if (fs.existsSync(stateFile(dir))) {
    throw cbError('CB_SDD_EXISTS', 'sdd.createChange', dir, `el cambio "${slug}" ya existe.`);
  }

  const cls = classifyComplexity(root, goal);
  const complexity = params.complexity && PHASE_SETS[params.complexity] ? params.complexity : cls.complexity;
  const phases = [...PHASE_SETS[complexity]];
  let specialists = [];
  try {
    specialists = detectSpecialistNeeds(root).needs.map((n) => n.id);
  } catch {}

  const progress = {};
  for (const phase of phases) progress[phase] = { status: 'pending', updatedAt: null, file: PHASE_FILES[phase], note: null };

  const state = {
    schemaVersion: '1.0.0',
    slug,
    goal,
    complexity,
    phases,
    progress,
    specialists,
    suggestedSpiders: cls.suggestedSpiders,
    recommendedLeanMode: cls.recommendedLeanMode,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    archived: false,
  };
  writeChangeState(dir, state);
  return state;
}

export function getChangeStatus(projectDir = process.cwd(), slug) {
  const root = path.resolve(projectDir || process.cwd());
  if (!slug) {
    const list = listChanges(root);
    return list.active[0] || null;
  }
  const dir = changeDir(root, slug, 'sdd.status');
  const state = readChangeState(dir);
  if (!state) return null;
  return { ...state, currentPhase: nextPendingPhase(state) };
}

export function listChanges(projectDir = process.cwd()) {
  const root = path.resolve(projectDir || process.cwd());
  const base = path.join(root, SDD_DIR);
  const active = [];
  const archived = [];
  if (fs.existsSync(base)) {
    for (const ent of fs.readdirSync(base, { withFileTypes: true })) {
      if (!ent.isDirectory() || ent.name === 'archive') continue;
      try {
        const st = readChangeState(path.join(base, ent.name));
        if (st) active.push({ ...st, currentPhase: nextPendingPhase(st) });
      } catch {}
    }
  }
  const archBase = path.join(root, SDD_ARCHIVE_DIR);
  if (fs.existsSync(archBase)) {
    for (const ent of fs.readdirSync(archBase, { withFileTypes: true })) {
      if (!ent.isDirectory()) continue;
      try {
        const st = readChangeState(path.join(archBase, ent.name));
        if (st) archived.push(st);
      } catch {}
    }
  }
  active.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
  archived.sort((a, b) => String(b.archivedAt || b.updatedAt).localeCompare(String(a.archivedAt || a.updatedAt)));
  return { active, archived };
}

/**
 * Genera el contrato conciso de una fase SDD inyectando mapa, disciplina Lean,
 * recuerdos relevantes y especialistas del proyecto.
 */
export function buildPhasePrompt(projectDir = process.cwd(), slug, phase) {
  const root = path.resolve(projectDir || process.cwd());
  const state = getChangeStatus(root, slug);
  if (!state) {
    throw cbError('CB_SDD_NOT_FOUND', 'sdd.phase', String(slug), `cambio SDD no encontrado: ${slug}`);
  }
  const targetPhase = phase || state.currentPhase || state.phases[0];
  if (!PHASE_FILES[targetPhase]) {
    throw cbError('CB_USAGE', 'sdd.phase', String(targetPhase), `fase invalida "${targetPhase}".`);
  }

  let mapText = '';
  try {
    mapText = buildCodebaseMap(root, { budget: 900 });
  } catch {}
  let memHits = [];
  try {
    memHits = memorySearch(root, { query: state.goal, limit: 3 }).results;
  } catch {}
  const leanText = buildLeanInstructions(state.recommendedLeanMode || 'full', { codebaseMap: mapText });

  const lines = [
    `# Fase SDD: ${targetPhase} — Cambio "${state.slug}" (${state.complexity})`,
    `Objetivo: ${state.goal}`,
    `Especialistas activos: ${state.specialists && state.specialists.length ? state.specialists.join(', ') : '(general)'}`,
    `Artefacto esperado: contextbase/changes/${state.slug}/${PHASE_FILES[targetPhase]}`,
    '',
  ];
  if (memHits.length) {
    lines.push('Recuerdos relevantes:');
    for (const m of memHits) lines.push(`- [${m.type}] ${m.title}${m.lifecycle === 'needs_review' ? ' (needs_review)' : ''}`);
    lines.push('');
  }
  if (targetPhase === 'spec') {
    lines.push('Incluye: requisitos verificables, casos borde, criterio de aceptacion y riesgos.');
  } else if (targetPhase === 'design') {
    lines.push('Incluye: alternativas consideradas, arquitectura minima, archivos a tocar y rollback.');
  } else if (targetPhase === 'tasks') {
    lines.push('Incluye: lista de tareas atomicas con checkbox `- [ ]` ordenadas por dependencia.');
  } else if (targetPhase === 'apply') {
    lines.push('Implementa solo las tareas asignadas siguiendo la escalera Lean.');
  } else if (targetPhase === 'verify') {
    lines.push('Ejecuta pruebas, contextbase slop, contextbase egm review y documenta la evidencia.');
  }
  lines.push('');
  lines.push(leanText.slice(0, 1100));
  return {
    slug: state.slug,
    phase: targetPhase,
    artifactPath: `contextbase/changes/${state.slug}/${PHASE_FILES[targetPhase]}`,
    prompt: lines.join('\n'),
  };
}

/**
 * Avanza una fase del cambio SDD escribiendo su artefacto y actualizando el DAG.
 */
export function advancePhase(projectDir = process.cwd(), slug, params = {}) {
  const root = path.resolve(projectDir || process.cwd());
  const dir = changeDir(root, slug, 'sdd.advance');
  const file = stateFile(dir);
  if (!fs.existsSync(file)) {
    throw cbError('CB_SDD_NOT_FOUND', 'sdd.advance', dir, `cambio SDD no encontrado: ${slug}`);
  }
  return withLock(file, () => {
    const state = readChangeState(dir);
    const phase = String(params.phase || nextPendingPhase(state) || '').toLowerCase();
    if (!state.phases.includes(phase)) {
      throw cbError('CB_USAGE', 'sdd.advance', phase, `la fase "${phase}" no pertenece al plan (${state.phases.join(', ')}).`);
    }
    const status = String(params.status || 'done').toLowerCase();
    if (!['pending', 'in_progress', 'done', 'skipped'].includes(status)) {
      throw cbError('CB_USAGE', 'sdd.advance', status, 'status invalido (pending|in_progress|done|skipped).');
    }
    const required = (PHASE_DEPS[phase] || []).filter((dep) => state.phases.includes(dep));
    if (status === 'done' && !params.force) {
      const missing = required.filter((dep) => !state.progress[dep] || !['done', 'skipped'].includes(state.progress[dep].status));
      if (missing.length) {
        throw cbError('CB_SDD_ORDER', 'sdd.advance', phase, `faltan fases previas completadas: ${missing.join(', ')}.`);
      }
    }
    if (typeof params.content === 'string' && params.content.trim()) {
      const target = resolveInside(dir, PHASE_FILES[phase], { op: 'sdd.advance', what: 'artefacto de fase' });
      writeAtomic(target, params.content.trim() + '\n');
    }
    state.progress[phase] = {
      status,
      updatedAt: new Date().toISOString(),
      file: PHASE_FILES[phase],
      note: params.note ? String(params.note) : null,
    };
    state.updatedAt = new Date().toISOString();
    writeChangeState(dir, state);
    return { ...state, currentPhase: nextPendingPhase(state) };
  });
}

/**
 * Verificacion determinista de un cambio SDD: tareas, guard, slop, auditoria y EGM.
 */
export async function verifyChange(projectDir = process.cwd(), slug) {
  const root = path.resolve(projectDir || process.cwd());
  const dir = changeDir(root, slug, 'sdd.verify');
  const state = readChangeState(dir);
  if (!state) {
    throw cbError('CB_SDD_NOT_FOUND', 'sdd.verify', dir, `cambio SDD no encontrado: ${slug}`);
  }

  const checks = [];
  let blockers = 0;
  let majors = 0;

  // 1. Tareas pendientes en tasks.md
  const tasksFile = path.join(dir, 'tasks.md');
  if (fs.existsSync(tasksFile)) {
    const raw = fs.readFileSync(tasksFile, 'utf8');
    const pending = (raw.match(/^- \[ \]\s+/gm) || []).length;
    checks.push({ id: 'tasks', ok: pending === 0, detail: pending === 0 ? 'todas las tareas marcadas' : `${pending} tarea(s) pendiente(s) en tasks.md` });
    if (pending > 0) majors += 1;
  }

  // 2. Guardia de archivos base
  try {
    const g = guardCheck(root);
    const ok = g.status === 'ok';
    checks.push({ id: 'guard', ok, detail: ok ? 'sin deriva' : `${g.drifts.length} deriva(s)` });
    if (!ok) majors += 1;
  } catch {}

  // 3. Antislop
  if (fs.existsSync(path.join(root, '.git'))) {
    try {
      const s = slop.scan(root);
      const ok = !s.findings || s.findings.length === 0;
      checks.push({ id: 'slop', ok, detail: ok ? '0 hallazgos' : `${s.findings.length} hallazgo(s) antislop` });
      if (!ok) majors += 1;
    } catch {}
  }

  // 4. Auditoria estatica rapida
  try {
    const aud = auditCodebase(root, { scope: 'diff' });
    const ok = aud.verdict === 'SHIP';
    checks.push({ id: 'audit', ok, detail: aud.summary });
    if (!ok) blockers += aud.counts.mustFix;
  } catch {}

  // 5. Revision EGM sobre spec/design si existen
  for (const docName of ['spec.md', 'design.md']) {
    const docPath = path.join(dir, docName);
    if (!fs.existsSync(docPath)) continue;
    try {
      const rev = await egmReview({ cwd: root, target: path.relative(root, docPath) });
      const ok = rev.verdict === 'PASS';
      checks.push({ id: `egm:${docName}`, ok, detail: `veredicto ${rev.verdict}` });
      if (rev.verdict === 'FAIL') blockers += 1;
      else if (rev.verdict === 'REFIX') majors += 1;
    } catch {}
  }

  const verdict = blockers > 0 ? 'FAIL' : majors > 0 ? 'REFIX' : 'PASS';
  const lines = [
    `# Verificacion SDD: ${state.slug}`,
    '',
    `Veredicto: ${verdict} | Blockers: ${blockers} | Majors: ${majors}`,
    '',
    '## Checks',
    ...checks.map((c) => `- [${c.ok ? 'PASS' : 'FAIL'}] ${c.id}: ${c.detail}`),
  ];
  writeAtomic(path.join(dir, 'verify.md'), lines.join('\n') + '\n');

  if (verdict === 'PASS' && state.phases.includes('verify')) {
    advancePhase(root, slug, { phase: 'verify', status: 'done', note: 'PASS automatico', force: true });
  }

  return { slug: state.slug, verdict, blockers, majors, checks };
}

/**
 * Archiva un cambio completado, guarda sus decisiones en memory.js y lo registra en changelog.md.
 */
export function archiveChange(projectDir = process.cwd(), slug) {
  const root = path.resolve(projectDir || process.cwd());
  const dir = changeDir(root, slug, 'sdd.archive');
  const state = readChangeState(dir);
  if (!state) {
    throw cbError('CB_SDD_NOT_FOUND', 'sdd.archive', dir, `cambio SDD no encontrado: ${slug}`);
  }
  const stamp = new Date().toISOString().slice(0, 10);
  const archiveName = `${stamp}-${state.slug}`;
  const archBase = path.join(root, SDD_ARCHIVE_DIR);
  fs.mkdirSync(archBase, { recursive: true });
  const dest = resolveInside(archBase, archiveName, { op: 'sdd.archive', what: 'directorio de archivo' });
  const targetDir = fs.existsSync(dest) ? `${dest}-${Date.now().toString(36)}` : dest;

  const updatedState = {
    ...state,
    archived: true,
    archivedAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
  if (updatedState.phases.includes('archive')) {
    updatedState.progress.archive = { status: 'done', updatedAt: updatedState.archivedAt, file: PHASE_FILES.archive, note: 'archivado' };
  }
  writeChangeState(dir, updatedState);
  fs.renameSync(dir, targetDir);

  // Promocion automatica a memoria persistente
  const summaryParts = [`Objetivo: ${state.goal}`, `Complejidad: ${state.complexity}`, `Fases: ${state.phases.join(' -> ')}`];
  for (const name of ['proposal.md', 'design.md', 'verify.md']) {
    const p = path.join(targetDir, name);
    if (fs.existsSync(p)) summaryParts.push(`${name}: ${fs.readFileSync(p, 'utf8').slice(0, 300).replace(/\s+/g, ' ').trim()}`);
  }
  try {
    memorySave(root, {
      title: `SDD archivado: ${state.slug}`,
      content: summaryParts.join('\n'),
      type: 'architecture',
      scope: 'project',
      topic_key: `sdd/${state.slug}`,
      tags: ['sdd', state.complexity],
    });
  } catch {}

  // Registro en changelog.md si existe
  const changelogFile = path.join(root, 'contextbase', 'changelog.md');
  if (fs.existsSync(changelogFile)) {
    try {
      withLock(changelogFile, () => {
        const current = fs.readFileSync(changelogFile, 'utf8');
        const next = appendEntry(current, `- [${stamp}] [sdd] Cambio archivado: ${state.slug} (${state.goal})`, 500);
        writeAtomic(changelogFile, next.content);
      });
    } catch {}
  }

  return { slug: state.slug, archivedTo: path.relative(root, targetDir).replace(/\\/g, '/'), memoryTopic: `sdd/${state.slug}` };
}

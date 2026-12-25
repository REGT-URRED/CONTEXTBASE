import fs from 'node:fs';
import path from 'node:path';
import { check as guardCheck } from './guard.js';
import { latestRun, readState } from './swarm.js';
import { collectSpecialistsState } from './specialists.js';
import { memoryContext } from './memory.js';
import { getLeanMode, resolveEffectiveLeanMode, scanDebt } from './lean.js';
import { listChanges } from './sdd.js';
import { readCachedIntrospection } from './introspect.js';
import { readCachedScenarios, formatScenariosForDigest } from './scenarios.js';
import { getActiveBlueprint, formatBlueprintForDigest } from './blueprint.js';

export const RULE_FILES = ['AGENTS.md', 'CLAUDE.md', '.cursorrules', '.windsurfrules', '.gemini/rules/contextbase.md', '.agents/rules/contextbase.md'];

function statOf(file) {
  try {
    const s = fs.statSync(file);
    return { exists: true, size: s.size, modified: s.mtime.toISOString(), days: Math.floor((Date.now() - s.mtimeMs) / 86400000) };
  } catch { return { exists: false }; }
}

function parseTasks(text) {
  const pending = [];
  const done = [];
  let inDone = false;
  for (const line of text.split(/\r?\n/)) {
    if (/^##\s/.test(line)) inDone = /completadas/i.test(line);
    const p = line.match(/^- \[ \]\s+(.+)$/);
    const d = line.match(/^- \[x\]\s+(.+)$/i);
    if (p) pending.push(p[1].trim());
    else if (d && inDone) done.push(d[1].trim());
  }
  const total = pending.length + done.length;
  return { pending, done, total, pct: total ? Math.round((done.length / total) * 100) : 0 };
}

function parseSecurity(text) {
  const out = { critical: 0, high: 0, parsed: false };
  if (!text) return out;
  const crit = text.match(/-?\s*critical\s*:\s*(\d+)/i);
  const high = text.match(/-?\s*high\s*:\s*(\d+)/i);
  if (crit || high || /sin vulnerabilidades/i.test(text) || /total\s+0/i.test(text)) out.parsed = true;
  out.critical = crit ? Number(crit[1]) : 0;
  out.high = high ? Number(high[1]) : 0;
  return out;
}

/**
 * Version de cada archivo de reglas. Una lectura fallida (EPERM/EBUSY/EISDIR) NO puede
 * tumbar el digest: se reporta como ilegible y el resto del estado sigue vivo.
 */
function ruleVersions(projectDir) {
  const present = [];
  const versions = [];
  const unreadable = [];
  for (const rel of RULE_FILES) {
    const full = path.join(projectDir, rel);
    if (!fs.existsSync(full)) continue;
    present.push(rel);
    let text;
    try {
      text = fs.readFileSync(full, 'utf8');
    } catch (err) {
      unreadable.push({ file: rel, code: (err && err.code) || 'read-error' });
      continue;
    }
    const m = text.match(/<!-- CONTEXTBASE:v([0-9.]+) -->/);
    versions.push({ file: rel, version: m ? m[1] : 'sin marca' });
  }
  return { present, versions, unreadable };
}

const EGM_VERDICT_FILE = path.join('contextbase', 'egm', 'verdict.json');
const EGM_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

function countOf(value) {
  if (Array.isArray(value)) return value.length;
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

/**
 * Estado EGM persistido por el pulso del latido en contextbase/egm/verdict.json.
 * Devuelve null si no hay veredicto legible: el digest omite la seccion entera
 * en vez de mostrar un control de calidad vacio o inventado.
 */
export function collectEgmState(projectDir) {
  try {
    const file = path.join(projectDir, EGM_VERDICT_FILE);
    if (!fs.existsSync(file)) return null;
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!raw || typeof raw !== 'object') return null;
    const verdict = raw.verdict || raw.veredicto || null;
    if (!verdict) return null;
    const stamp = raw.at || raw.revisado || raw.timestamp || null;
    const atMs = stamp ? Date.parse(stamp) : NaN;
    return {
      verdict: String(verdict),
      blockers: countOf(raw.blockers ?? raw.blocker),
      majors: countOf(raw.majors ?? raw.major),
      nits: countOf(raw.nits ?? raw.nit),
      drift: countOf(raw.drift),
      at: Number.isFinite(atMs) ? new Date(atMs).toISOString() : null,
      // Sin fecha no se puede probar frescura: se trata como vencido.
      stale: !Number.isFinite(atMs) || (Date.now() - atMs) > EGM_MAX_AGE_MS
    };
  } catch {
    return null;
  }
}

function collectWebSummary(projectDir) {
  try {
    const run = latestRun(projectDir);
    if (!run) return null;
    const st = readState(projectDir, run);
    if (!st) return null;
    return {
      run: st.run,
      prey: st.prey || st.task,
      spiders: Array.isArray(st.workers) ? st.workers.length : 0,
      flowState: st.flowState || 'EN_ZONA',
      savingsPct: st.tokenEconomy ? st.tokenEconomy.savingsPct : null,
    };
  } catch {
    return null;
  }
}

function collectProfileSummary(projectDir) {
  try {
    const file = path.join(projectDir, 'contextbase', 'profile.json');
    if (!fs.existsSync(file)) return null;
    const p = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!p || typeof p !== 'object') return null;
    return {
      ecosystems: Array.isArray(p.ecosystems) ? p.ecosystems : [],
      packageManager: p.packageManager || null,
      testCommand: p.commands && p.commands.test ? p.commands.test : null,
      sizeTier: p.sizeTier || null,
    };
  } catch {
    return null;
  }
}

function collectMapPreview(projectDir, maxChars = 1000) {
  try {
    const file = path.join(projectDir, 'contextbase', 'codebase-map.txt');
    if (!fs.existsSync(file)) return '';
    const raw = fs.readFileSync(file, 'utf8').trim();
    return raw.length > maxChars ? raw.slice(0, maxChars) + '\n...' : raw;
  } catch {
    return '';
  }
}

function collectLeanSummary(projectDir) {
  try {
    const mode = getLeanMode(projectDir);
    const resolved = resolveEffectiveLeanMode(projectDir, { mode });
    let debtNoTrigger = 0;
    let debtTotal = 0;
    const debtFile = path.join(projectDir, 'contextbase', 'debt.md');
    if (fs.existsSync(debtFile)) {
      const m = fs.readFileSync(debtFile, 'utf8').match(/(\d+)\s+marcadores,\s*(\d+)\s+sin trigger/i);
      if (m) { debtTotal = Number(m[1]); debtNoTrigger = Number(m[2]); }
    } else if (process.env.CONTEXTBASE_DIGEST_SCAN_DEBT === '1') {
      const d = scanDebt(projectDir);
      debtTotal = d.total;
      debtNoTrigger = d.noTrigger;
    }
    return { mode, resolvedMode: resolved.effective, debtTotal, debtNoTrigger };
  } catch {
    return { mode: 'auto', resolvedMode: 'full', debtTotal: 0, debtNoTrigger: 0 };
  }
}

function collectMemorySummary(projectDir) {
  try {
    return memoryContext(projectDir, { limit: 3 });
  } catch {
    return null;
  }
}

function collectSddSummary(projectDir) {
  try {
    const list = listChanges(projectDir);
    if (!list.active.length) return null;
    return {
      activeCount: list.active.length,
      active: list.active.slice(0, 2).map((c) => ({
        slug: c.slug,
        complexity: c.complexity,
        currentPhase: c.currentPhase || 'archive',
      })),
    };
  } catch {
    return null;
  }
}

function collectIntrospectSummary(projectDir) {
  try {
    const r = readCachedIntrospection(projectDir);
    if (!r) return null;
    const s = r.surfaces || {};
    return {
      scale: r.scale || 'small',
      totalFiles: Number(r.totalFiles) || 0,
      scopeMode: (r.boundaries && r.boundaries.scopeMode) || 'full',
      examinedCount: (r.boundaries && r.boundaries.examinedCount) || 0,
      notExaminedCount: (r.boundaries && r.boundaries.notExaminedCount) || 0,
      hotspots: Array.isArray(r.hotspots) ? r.hotspots.slice(0, 3).map((h) => h.file) : [],
      surfacesCount: {
        routes: Array.isArray(s.routes) ? s.routes.length : 0,
        cliCommands: Array.isArray(s.cliCommands) ? s.cliCommands.length : 0,
        schemas: Array.isArray(s.schemas) ? s.schemas.length : 0,
        trustBoundaries: Array.isArray(s.trustBoundaries) ? s.trustBoundaries.length : 0,
      },
    };
  } catch {
    return null;
  }
}

function collectScenariosSummary(projectDir) {
  try {
    const r = readCachedScenarios(projectDir);
    if (!r) return null;
    return {
      goal: r.goal || '',
      surfaces: Array.isArray(r.surfaces) ? r.surfaces : [],
      happyPaths: Array.isArray(r.happyPaths) ? r.happyPaths.slice(0, 2) : [],
      unhappyPaths: Array.isArray(r.unhappyPaths) ? r.unhappyPaths.slice(0, 3) : [],
      totalHappy: Array.isArray(r.happyPaths) ? r.happyPaths.length : 0,
      totalUnhappy: Array.isArray(r.unhappyPaths) ? r.unhappyPaths.length : 0,
    };
  } catch {
    return null;
  }
}

function collectBlueprintSummary(projectDir) {
  try {
    return getActiveBlueprint(projectDir);
  } catch {
    return null;
  }
}

export function collectState(projectDir) {
  const contextDir = path.join(projectDir, 'contextbase');
  const read = f => { try { return fs.readFileSync(path.join(contextDir, f), 'utf8'); } catch { return ''; } };
  const taskText = read('tasklist.md');
  const componentesText = read('componentes.md');
  const files = {};
  for (const name of ['fundamentos.md', 'changelog.md', 'tasklist.md', 'componentes.md']) files[name] = statOf(path.join(contextDir, name));
  return {
    project: path.basename(path.resolve(projectDir)),
    dir: path.resolve(projectDir),
    contextDirExists: fs.existsSync(contextDir),
    files,
    tasks: parseTasks(taskText),
    security: { ...parseSecurity(componentesText), informe: files['componentes.md'].exists ? files['componentes.md'].days : null },
    rules: ruleVersions(projectDir),
    web: collectWebSummary(projectDir),
    egm: collectEgmState(projectDir),
    specialists: (() => { try { return collectSpecialistsState(projectDir); } catch { return null; } })(),
    profile: collectProfileSummary(projectDir),
    introspect: collectIntrospectSummary(projectDir),
    scenarios: collectScenariosSummary(projectDir),
    blueprint: collectBlueprintSummary(projectDir),
    lean: collectLeanSummary(projectDir),
    memory: collectMemorySummary(projectDir),
    sdd: collectSddSummary(projectDir),
    codebaseMap: collectMapPreview(projectDir, 1000),
    guard: (() => { try { const r = guardCheck(projectDir); return { status: r.status, drifts: (r.drifts || []).map(d => ({ file: d.file, kind: d.kind })) }; } catch { return { status: 'unknown', drifts: [] }; } })()
  };
}

export function evaluateHealth(state, ownVersion) {
  const problems = [];
  if (!state.contextDirExists) problems.push('Falta contextbase/ (ejecutar contextbase init).');
  if (!state.files['componentes.md'].exists) problems.push('Falta componentes.md (ejecutar contextbase audit).');
  else if (state.files['componentes.md'].days > 7) problems.push('componentes.md desactualizado (' + state.files['componentes.md'].days + ' dias; ejecutar contextbase audit).');
  if (state.security.critical > 0) problems.push('Vulnerabilidades critical: ' + state.security.critical + ' (corregir antes de continuar).');
  if (state.security.high > 0) problems.push('Vulnerabilidades high: ' + state.security.high + ' (corregir antes de continuar).');
  const unreadable = (state.rules && state.rules.unreadable) || [];
  for (const item of unreadable) {
    problems.push(`[ContextBase Error] CB_CONTEXT_READ | context.rules | ${item.file} | no se pudo leer (${item.code}): el digest continua sin su version de reglas.`);
  }
  const drift = state.rules.versions.filter(r => r.version !== ownVersion);
  if (drift.length > 0) problems.push('Reglas de agente desactualizadas en: ' + drift.map(d => d.file).join(', ') + ' (ejecutar contextbase sync).');
  if (state.guard && state.guard.status !== 'ok') problems.push('Deriva en archivos base: ' + (state.guard.drifts || []).map(d => d.file).join(', ') + ' (ejecutar contextbase guard).');
  return { ok: problems.length === 0, problems };
}

/**
 * Digest compacto y determinista para iniciar una sesion de agente sin volcar archivos completos.
 */
export function buildDigest(state, ownVersion) {
  const date = new Date().toISOString().slice(0, 10);
  const lines = [];
  lines.push('# ContextBase :: ' + state.project);
  lines.push('Fecha: ' + date + ' | version CLI: ' + ownVersion + ' | Filosofia: "No es la IA, es quien controla a la IA"');
  if (state.profile || state.lean || state.introspect) {
    const bits = [];
    if (state.profile && state.profile.ecosystems && state.profile.ecosystems.length) bits.push('Stack: ' + state.profile.ecosystems.join(','));
    if (state.introspect && state.introspect.scale) bits.push('Escala: ' + state.introspect.scale);
    else if (state.profile && state.profile.sizeTier) bits.push('Escala: ' + state.profile.sizeTier);
    if (state.profile && state.profile.packageManager) bits.push('PM: ' + state.profile.packageManager);
    if (state.profile && state.profile.testCommand) bits.push('Test: ' + state.profile.testCommand);
    if (state.lean) bits.push('Lean: ' + (state.lean.mode === 'auto' ? `auto->${state.lean.resolvedMode}` : state.lean.mode));
    if (bits.length) lines.push(bits.join(' | '));
  }
  lines.push('');
  lines.push('## Tareas pendientes (' + state.tasks.pending.length + ')');
  if (state.tasks.pending.length === 0) lines.push('- Sin pendientes registradas.');
  else state.tasks.pending.slice(0, 10).forEach((t, i) => lines.push((i + 1) + '. ' + t));
  if (state.tasks.pending.length > 10) lines.push('- ... y ' + (state.tasks.pending.length - 10) + ' mas en contextbase/tasklist.md');
  lines.push('');
  lines.push('## Progreso');
  lines.push('Completadas: ' + state.tasks.done.length + ' | Pendientes: ' + state.tasks.pending.length + ' | Avance: ' + state.tasks.pct + '%');
  lines.push('');
  lines.push('## Componentes y seguridad');
  if (!state.files['componentes.md'].exists) lines.push('- Sin informe. Ejecutar: contextbase audit');
  else {
    const sec = state.security;
    const sev = sec.parsed ? ('critical ' + sec.critical + ', high ' + sec.high) : 'sin conteo interpretable';
    lines.push('- Informe de hace ' + state.files['componentes.md'].days + ' dias (' + sev + ').');
  }
  lines.push('');
  lines.push('## Guardia de archivos base');
  if (!state.guard) lines.push('- Sin datos.');
  else if (state.guard.status === 'ok') lines.push('- OK');
  else lines.push('- Deriva: ' + (state.guard.drifts || []).map(d => d.file + ' (' + d.kind + ')').join(', '));
  // Control de calidad EGM: 3 lineas como maximo, y solo si hay veredicto.
  if (state.egm) {
    const egm = state.egm;
    lines.push('');
    lines.push('## Control de calidad EGM');
    lines.push('Veredicto: ' + egm.verdict + ' | Blockers: ' + egm.blockers + ' | Majors: ' + egm.majors + ' | Nits: ' + egm.nits + ' | Drift: ' + egm.drift + ' | Revisado: ' + (egm.at || 'sin fecha') + (egm.stale ? ' | Estado: vencido' : ''));
    if (egm.stale) lines.push('Accion: ejecuta "contextbase egm review" y refresca el veredicto (vencido hace mas de 7 dias).');
    else if (egm.verdict !== 'PASS') lines.push('Accion: ejecuta "contextbase egm review" y corrige los blocker/major antes de cerrar.');
  }
  lines.push('');
  lines.push('## Telaraña y Enjambre (Web / Swarm)');
  if (state.web) {
    lines.push(`- Run activo: ${state.web.run} | Flujo: ${state.web.flowState} | Arañas: ${state.web.spiders} | Ahorro tokens: ${state.web.savingsPct ?? 80}%`);
  } else {
    lines.push('- Orquestacion aislada por worktrees y Árbitro Automático (PASS/REFIX/RERUN/FAIL). Ver: contextbase web flow');
  }
  if (state.specialists && state.specialists.roles && state.specialists.roles.length) {
    lines.push('');
    lines.push('## Cuadrilla de Especialistas (temporal)');
    const names = state.specialists.roles.map((role) => role.id).join(', ');
    lines.push(`- Activos (${state.specialists.count}): ${names} -> contextbase/specialists/<rol>.md`);
    lines.push('- Se provisionan solos por necesidad del proyecto; al cerrar: contextbase specialists release');
  }
  lines.push('');
  lines.push('## Salud');
  const health = evaluateHealth(state, ownVersion);
  if (health.ok) lines.push('- OK');
  else health.problems.forEach(p => lines.push('- ' + p));
  if (state.memory && (state.memory.latestSummary || (state.memory.recentDecisions && state.memory.recentDecisions.length) || state.memory.needsReview > 0)) {
    lines.push('');
    lines.push('## Memoria estructurada');
    if (state.memory.latestSummary) {
      const snippet = String(state.memory.latestSummary.content || '').replace(/\s+/g, ' ').trim().slice(0, 180);
      lines.push('- Ultima sesion: ' + snippet);
    }
    for (const d of (state.memory.recentDecisions || []).slice(0, 3)) {
      lines.push(`- [${d.type}] ${d.title}${d.lifecycle === 'needs_review' ? ' (needs_review)' : ''}`);
    }
    if (state.memory.needsReview > 0) {
      lines.push(`- Aviso: ${state.memory.needsReview} recuerdo(s) en needs_review (contextbase memory review --action=list).`);
    }
  }
  if (state.sdd && state.sdd.active && state.sdd.active.length) {
    lines.push('');
    lines.push('## SDD activo');
    for (const c of state.sdd.active) {
      lines.push(`- ${c.slug} (${c.complexity}) -> fase: ${c.currentPhase}`);
    }
  }
  if (state.blueprint) {
    const bpText = formatBlueprintForDigest(state.blueprint);
    if (bpText) {
      lines.push('');
      lines.push('## Obra Activa (Fases Estrictas)');
      lines.push(bpText);
    }
  }
  if (state.introspect || state.scenarios) {
    lines.push('');
    lines.push('## Introspección y Escenarios (Happy + Unhappy)');
    if (state.introspect) {
      const hot = state.introspect.hotspots && state.introspect.hotspots.length
        ? ` | Hotspots: ${state.introspect.hotspots.join(', ')}`
        : '';
      lines.push(`- Evidencia REA (${state.introspect.scale}, ${state.introspect.scopeMode}): ${state.introspect.examinedCount} inspeccionado(s), ${state.introspect.notExaminedCount} en notExamined${hot}`);
    }
    if (state.scenarios) {
      const formatted = formatScenariosForDigest(state.scenarios);
      if (formatted) lines.push(formatted);
    }
  }
  if (state.lean && state.lean.resolvedMode !== 'off') {
    lines.push('');
    lines.push('## Disciplina Lean');
    lines.push('- Escalera: 1.Existe? 2.Reutiliza 3.Stdlib 4.Nativo 5.Dep instalada 6.Una linea 7.Minimo con prueba. No recortar seguridad/errores/a11y.');
    if (state.lean.debtNoTrigger > 0) lines.push(`- Deuda: ${state.lean.debtNoTrigger} marcador(es) shortcut sin trigger (contextbase debt).`);
    if (state.codebaseMap) {
      const currentLen = lines.join('\n').length;
      const mapBudget = Math.max(180, Math.min(700, 2600 - currentLen));
      lines.push(state.codebaseMap.slice(0, mapBudget));
    }
  }
  lines.push('');
  lines.push('## Siguiente accion');
  if (state.security.critical > 0 || state.security.high > 0) lines.push('- Corregir brechas critical/high y registrarlas en tasklist.md.');
  else if (!state.files['componentes.md'].exists || state.files['componentes.md'].days > 7) lines.push('- Regenerar inventario: contextbase audit');
  else if (state.rules.versions.some(r => r.version !== ownVersion)) lines.push('- Sincronizar reglas: contextbase sync');
  else if (state.tasks.pending.length > 0) lines.push('- Continuar con: ' + state.tasks.pending[0]);
  else lines.push('- Sin pendientes: registrar el proximo objetivo.');
  return lines.join('\n');
}

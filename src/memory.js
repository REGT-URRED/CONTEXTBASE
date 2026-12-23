import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { cbError, withLock, writeAtomic } from './fsutil.js';
import { resolveInside } from './sandbox.js';

export const MEMORY_TYPES = [
  'decision',
  'bugfix',
  'architecture',
  'discovery',
  'pattern',
  'config',
  'preference',
  'session_summary',
];

export const MEMORY_STATUSES = ['active', 'needs_review', 'superseded', 'archived'];

const MEMORY_TYPE_SET = new Set(MEMORY_TYPES);
const MEMORY_STATUS_SET = new Set(MEMORY_STATUSES);
const DEDUP_WINDOW_MS = 60 * 1000;
const DEFAULT_STALE_DAYS = 30;
const STOP_WORDS = new Set([
  'de', 'la', 'el', 'en', 'y', 'a', 'los', 'las', 'un', 'una', 'unos', 'unas', 'por', 'para', 'con', 'sin',
  'del', 'al', 'es', 'son', 'que', 'se', 'su', 'sus', 'no', 'si', 'lo', 'le', 'les', 'como', 'mas', 'pero',
  'the', 'and', 'for', 'with', 'from', 'that', 'this', 'are', 'was', 'were', 'not', 'into', 'have', 'has',
]);

function resolveHome(options = {}) {
  return path.resolve(options.homeDir || process.env.CONTEXTBASE_HOME || os.homedir());
}

function isHomeDir(dir, options = {}) {
  try {
    const root = path.resolve(dir);
    const home = resolveHome(options);
    if (process.platform === 'win32' ? root.toLowerCase() === home.toLowerCase() : root === home) return true;
    const realHome = path.resolve(os.homedir());
    return process.platform === 'win32' ? root.toLowerCase() === realHome.toLowerCase() : root === realHome;
  } catch {
    return false;
  }
}

function storePaths(projectDir, scope = 'project', options = {}) {
  if (scope === 'personal') {
    const dir = path.join(resolveHome(options), '.contextbase', 'memory');
    return {
      scope: 'personal',
      dir,
      entriesFile: path.join(dir, 'entries.jsonl'),
      indexFile: path.join(dir, 'index.json'),
    };
  }
  const dir = path.join(path.resolve(projectDir || process.cwd()), 'contextbase', 'memory');
  return {
    scope: 'project',
    dir,
    entriesFile: path.join(dir, 'entries.jsonl'),
    indexFile: path.join(dir, 'index.json'),
  };
}

function readEntries(entriesFile) {
  if (!fs.existsSync(entriesFile)) return [];
  let raw = '';
  try {
    raw = fs.readFileSync(entriesFile, 'utf8');
  } catch {
    return [];
  }
  const out = [];
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const parsed = JSON.parse(trimmed);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) out.push(parsed);
    } catch {
      // Linea corrupta aislada: se omite para no perder el resto del historial.
    }
  }
  return out;
}

function buildIndex(entries) {
  const byType = {};
  const byStatus = {};
  const topics = {};
  for (const e of entries) {
    byType[e.type] = (byType[e.type] || 0) + 1;
    byStatus[e.status] = (byStatus[e.status] || 0) + 1;
    if (e.topic_key && e.status === 'active') topics[e.topic_key] = e.id;
  }
  return {
    version: 1,
    updatedAt: new Date().toISOString(),
    total: entries.length,
    nextId: entries.reduce((max, e) => Math.max(max, Number(e.id) || 0), 0) + 1,
    byType,
    byStatus,
    topics,
  };
}

function writeStore(paths, entries) {
  fs.mkdirSync(paths.dir, { recursive: true });
  const body = entries.map((e) => JSON.stringify(e)).join('\n') + (entries.length ? '\n' : '');
  writeAtomic(paths.entriesFile, body);
  writeAtomic(paths.indexFile, JSON.stringify(buildIndex(entries), null, 2) + '\n');
}

function tokenize(text) {
  return String(text || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .split(/[^a-z0-9_]+/)
    .filter((t) => t.length >= 2 && !STOP_WORDS.has(t));
}

function normalizeStringList(list) {
  if (!Array.isArray(list)) return [];
  const seen = new Set();
  const out = [];
  for (const item of list) {
    const val = String(item || '').trim();
    if (!val || seen.has(val)) continue;
    seen.add(val);
    out.push(val);
  }
  return out;
}

function normalizeFiles(projectDir, scope, files) {
  const list = normalizeStringList(files).map((f) => f.replace(/\\/g, '/'));
  if (scope !== 'project' || !list.length) return list;
  const root = path.resolve(projectDir || process.cwd());
  const safe = [];
  for (const rel of list) {
    resolveInside(root, rel, { op: 'memorySave.files', what: 'archivo referenciado' });
    safe.push(rel);
  }
  return safe;
}

function validateScope(scope) {
  const val = String(scope || 'project').toLowerCase();
  if (val !== 'project' && val !== 'personal') {
    throw cbError('CB_MEMORY_SCHEMA', 'memory', String(scope), `scope invalido "${scope}" (usa: project|personal).`);
  }
  return val;
}

function validateType(type, fallback = 'decision') {
  const val = String(type || fallback).toLowerCase();
  if (!MEMORY_TYPE_SET.has(val)) {
    throw cbError('CB_MEMORY_SCHEMA', 'memory', val, `type invalido "${val}" (validos: ${MEMORY_TYPES.join('|')}).`);
  }
  return val;
}

function validateStatus(status) {
  const val = String(status || '').toLowerCase();
  if (!MEMORY_STATUS_SET.has(val)) {
    throw cbError('CB_MEMORY_SCHEMA', 'memory', val, `status invalido "${val}" (validos: ${MEMORY_STATUSES.join('|')}).`);
  }
  return val;
}

function validateContent(content) {
  if (typeof content !== 'string' || !content.trim()) {
    throw cbError(
      'CB_MEMORY_SCHEMA',
      'memorySave',
      'content',
      'content debe ser un string no vacio (no se aceptan objetos ni arrays).'
    );
  }
  return content.trim();
}

function evaluateLifecycle(entry, projectDir, staleAfterDays = DEFAULT_STALE_DAYS) {
  if (entry.status !== 'active') return { lifecycle: entry.status, staleReason: null };
  const refTime = Date.parse(entry.reviewedAt || entry.updatedAt || entry.createdAt || '') || 0;
  if (entry.scope === 'project' && Array.isArray(entry.files) && entry.files.length > 0 && projectDir) {
    const root = path.resolve(projectDir);
    for (const rel of entry.files) {
      let abs;
      try {
        abs = resolveInside(root, rel, { op: 'memoryLifecycle', what: 'archivo referenciado' });
      } catch {
        continue;
      }
      if (!fs.existsSync(abs)) {
        return { lifecycle: 'needs_review', staleReason: `archivo eliminado: ${rel}` };
      }
      try {
        const mtimeMs = fs.statSync(abs).mtimeMs;
        if (refTime && mtimeMs > refTime + 1000) {
          return { lifecycle: 'needs_review', staleReason: `archivo modificado tras registro: ${rel}` };
        }
      } catch {}
    }
  }
  if (refTime && staleAfterDays > 0) {
    const ageDays = (Date.now() - refTime) / 86400000;
    if (ageDays > staleAfterDays) {
      return { lifecycle: 'needs_review', staleReason: `sin revision hace ${Math.floor(ageDays)} dias` };
    }
  }
  return { lifecycle: 'active', staleReason: null };
}

function decorateEntry(entry, projectDir, options = {}) {
  const staleAfterDays = Number.isFinite(options.staleAfterDays) ? Number(options.staleAfterDays) : DEFAULT_STALE_DAYS;
  const lc = evaluateLifecycle(entry, projectDir, staleAfterDays);
  return { ...entry, lifecycle: lc.lifecycle, staleReason: lc.staleReason };
}

/**
 * Guarda o actualiza (upsert por topic_key) un recuerdo estructurado.
 */
export function memorySave(projectDir = process.cwd(), input = {}, options = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw cbError('CB_MEMORY_SCHEMA', 'memorySave', 'input', 'se esperaba un objeto con title y content.');
  }
  const scope = validateScope(input.scope || options.scope || 'project');
  if (scope === 'project' && isHomeDir(projectDir, options)) {
    return { saved: false, skipped: 'home-directory', entry: null };
  }
  const content = validateContent(input.content);
  const title = String(input.title || '').trim();
  if (!title) {
    throw cbError('CB_MEMORY_SCHEMA', 'memorySave', 'title', 'title es obligatorio y debe ser texto no vacio.');
  }
  const type = validateType(input.type, 'decision');
  const topicKey = input.topic_key ? String(input.topic_key).trim() : null;
  const tags = normalizeStringList(input.tags);
  const files = normalizeFiles(projectDir, scope, input.files);
  const projectName = path.basename(path.resolve(projectDir || process.cwd()));
  const paths = storePaths(projectDir, scope, options);

  fs.mkdirSync(paths.dir, { recursive: true });
  return withLock(paths.entriesFile, () => {
    const entries = readEntries(paths.entriesFile);
    const now = new Date().toISOString();
    const nowMs = Date.now();

    if (topicKey) {
      const idx = entries.findIndex((e) => e.topic_key === topicKey && e.status !== 'archived');
      if (idx >= 0) {
        const prev = entries[idx];
        if (prev.title === title && prev.content === content && prev.type === type) {
          return { saved: true, action: 'unchanged', deduplicated: true, entry: decorateEntry(prev, projectDir, options) };
        }
        const updated = {
          ...prev,
          title,
          content,
          type,
          tags: tags.length ? tags : prev.tags || [],
          files: files.length ? files : prev.files || [],
          status: 'active',
          updatedAt: now,
          revision: (Number(prev.revision) || 1) + 1,
        };
        entries[idx] = updated;
        writeStore(paths, entries);
        return { saved: true, action: 'updated', entry: decorateEntry(updated, projectDir, options) };
      }
    } else {
      const dup = entries.find((e) => {
        if (e.status !== 'active' || e.title !== title || e.content !== content || e.type !== type) return false;
        const ts = Date.parse(e.updatedAt || e.createdAt || '') || 0;
        return nowMs - ts <= DEDUP_WINDOW_MS;
      });
      if (dup) {
        return { saved: true, action: 'unchanged', deduplicated: true, entry: decorateEntry(dup, projectDir, options) };
      }
    }

    const nextId = entries.reduce((max, e) => Math.max(max, Number(e.id) || 0), 0) + 1;
    const entry = {
      id: nextId,
      uid: `mem-${randomUUID().slice(0, 8)}`,
      title,
      content,
      type,
      scope,
      topic_key: topicKey,
      files,
      tags,
      status: 'active',
      supersedes: null,
      project: scope === 'project' ? projectName : String(input.project || projectName),
      createdAt: now,
      updatedAt: now,
      reviewedAt: now,
      revision: 1,
    };
    entries.push(entry);
    writeStore(paths, entries);
    return { saved: true, action: 'created', entry: decorateEntry(entry, projectDir, options) };
  });
}

function loadScopes(projectDir, scope = 'all', options = {}) {
  const s = String(scope || 'all').toLowerCase();
  const list = [];
  if (s === 'all' || s === 'project') {
    const pPaths = storePaths(projectDir, 'project', options);
    for (const e of readEntries(pPaths.entriesFile)) list.push(decorateEntry(e, projectDir, options));
  }
  if (s === 'all' || s === 'personal') {
    const uPaths = storePaths(projectDir, 'personal', options);
    for (const e of readEntries(uPaths.entriesFile)) list.push(decorateEntry(e, projectDir, options));
  }
  return list;
}

function scoreEntry(entry, queryTerms, docFreq, totalDocs, avgLen) {
  if (!queryTerms.length) {
    const ts = Date.parse(entry.updatedAt || entry.createdAt || '') || 0;
    return ts / 1e13;
  }
  const fields = [
    { tokens: tokenize(entry.title), weight: 3.0 },
    { tokens: tokenize(entry.topic_key || ''), weight: 2.5 },
    { tokens: tokenize((entry.tags || []).concat(entry.files || []).join(' ')), weight: 2.0 },
    { tokens: tokenize(entry.content), weight: 1.0 },
  ];
  const docLen = Math.max(1, fields.reduce((acc, f) => acc + f.tokens.length, 0));
  const k1 = 1.2;
  const b = 0.75;
  let score = 0;

  for (const term of queryTerms) {
    let tf = 0;
    for (const f of fields) {
      let count = 0;
      for (const tok of f.tokens) if (tok === term) count += 1;
      tf += count * f.weight;
    }
    if (tf === 0) continue;
    const df = docFreq.get(term) || 1;
    const idf = Math.log(1 + (totalDocs - df + 0.5) / (df + 0.5));
    const norm = tf + k1 * (1 - b + b * (docLen / Math.max(1, avgLen)));
    score += idf * ((tf * (k1 + 1)) / norm);
  }

  const ts = Date.parse(entry.updatedAt || entry.createdAt || '') || 0;
  const daysOld = ts ? Math.max(0, (Date.now() - ts) / 86400000) : 90;
  const recencyBoost = 1 / (1 + daysOld / 60) * 0.25;
  return score > 0 ? score + recencyBoost : 0;
}

/**
 * Busqueda BM25/TF-IDF determinista sobre la memoria del proyecto y/o personal.
 */
export function memorySearch(projectDir = process.cwd(), params = {}, options = {}) {
  const {
    query = '',
    type = null,
    scope = 'all',
    status = 'active',
    limit = 10,
    includeStale = true,
  } = params || {};

  let entries = loadScopes(projectDir, scope, options);
  if (type) entries = entries.filter((e) => e.type === String(type).toLowerCase());
  if (status && status !== 'all') {
    entries = entries.filter((e) => e.status === status || (status === 'active' && includeStale && e.lifecycle === 'needs_review'));
  }
  if (!includeStale) entries = entries.filter((e) => e.lifecycle !== 'needs_review');

  const queryTerms = Array.from(new Set(tokenize(query)));
  const docTokens = entries.map((e) => tokenize(`${e.title} ${e.topic_key || ''} ${(e.tags || []).join(' ')} ${(e.files || []).join(' ')} ${e.content}`));
  const docFreq = new Map();
  let totalLen = 0;
  for (const toks of docTokens) {
    totalLen += toks.length;
    for (const t of new Set(toks)) docFreq.set(t, (docFreq.get(t) || 0) + 1);
  }
  const avgLen = entries.length ? totalLen / entries.length : 1;

  const ranked = entries
    .map((e) => ({ entry: e, score: scoreEntry(e, queryTerms, docFreq, entries.length, avgLen) }))
    .filter((item) => !queryTerms.length || item.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, Math.max(1, Math.min(100, Number(limit) || 10)));

  return {
    query: String(query || ''),
    totalMatches: ranked.length,
    results: ranked.map(({ entry, score }) => ({
      ...entry,
      score: Number(score.toFixed(4)),
    })),
  };
}

export function memoryGet(projectDir = process.cwd(), params = {}, options = {}) {
  const { id = null, topic_key = null, scope = 'all' } = params || {};
  const entries = loadScopes(projectDir, scope, options);
  if (id !== null && id !== undefined && id !== '') {
    const numId = Number(id);
    return entries.find((e) => e.id === numId) || null;
  }
  if (topic_key) {
    const matches = entries.filter((e) => e.topic_key === String(topic_key).trim() && e.status !== 'archived');
    return matches.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)))[0] || null;
  }
  return null;
}

export function memoryUpdate(projectDir = process.cwd(), input = {}, options = {}) {
  const scope = validateScope(input.scope || options.scope || 'project');
  if (scope === 'project' && isHomeDir(projectDir, options)) {
    throw cbError('CB_HOME_GUARD', 'memoryUpdate', projectDir, 'no se actualiza memoria de proyecto dentro del directorio personal.');
  }
  const id = Number(input.id);
  if (!Number.isInteger(id) || id <= 0) {
    throw cbError('CB_MEMORY_SCHEMA', 'memoryUpdate', String(input.id), 'id debe ser un entero positivo.');
  }
  const paths = storePaths(projectDir, scope, options);
  fs.mkdirSync(paths.dir, { recursive: true });
  return withLock(paths.entriesFile, () => {
    const entries = readEntries(paths.entriesFile);
    const idx = entries.findIndex((e) => e.id === id);
    if (idx < 0) {
      throw cbError('CB_MEMORY_NOT_FOUND', 'memoryUpdate', String(id), `no existe un recuerdo con id ${id} en scope "${scope}".`);
    }
    const prev = entries[idx];
    const next = {
      ...prev,
      title: input.title !== undefined ? String(input.title).trim() || prev.title : prev.title,
      content: input.content !== undefined ? validateContent(input.content) : prev.content,
      type: input.type !== undefined ? validateType(input.type) : prev.type,
      tags: input.tags !== undefined ? normalizeStringList(input.tags) : prev.tags,
      files: input.files !== undefined ? normalizeFiles(projectDir, scope, input.files) : prev.files,
      status: input.status !== undefined ? validateStatus(input.status) : prev.status,
      updatedAt: new Date().toISOString(),
      revision: (Number(prev.revision) || 1) + 1,
    };
    entries[idx] = next;
    writeStore(paths, entries);
    return decorateEntry(next, projectDir, options);
  });
}

export function memoryReview(projectDir = process.cwd(), params = {}, options = {}) {
  const action = String((params && params.action) || 'list').toLowerCase();
  const scope = params && params.scope ? String(params.scope).toLowerCase() : (action === 'list' ? 'all' : 'project');

  if (action === 'list') {
    const entries = loadScopes(projectDir, scope, options);
    const needsReview = entries.filter((e) => e.lifecycle === 'needs_review');
    return {
      action: 'list',
      totalActive: entries.filter((e) => e.status === 'active').length,
      needsReviewCount: needsReview.length,
      items: needsReview,
    };
  }

  if (!['mark_reviewed', 'archive', 'supersede'].includes(action)) {
    throw cbError('CB_MEMORY_SCHEMA', 'memoryReview', action, 'action invalida (usa: list|mark_reviewed|archive|supersede).');
  }
  const targetScope = validateScope(scope === 'all' ? 'project' : scope);
  if (targetScope === 'project' && isHomeDir(projectDir, options)) {
    throw cbError('CB_HOME_GUARD', 'memoryReview', projectDir, 'no se modifica memoria de proyecto dentro del directorio personal.');
  }
  const id = Number(params.id);
  if (!Number.isInteger(id) || id <= 0) {
    throw cbError('CB_MEMORY_SCHEMA', 'memoryReview', String(params.id), `action "${action}" requiere un id entero positivo.`);
  }
  const paths = storePaths(projectDir, targetScope, options);
  fs.mkdirSync(paths.dir, { recursive: true });
  return withLock(paths.entriesFile, () => {
    const entries = readEntries(paths.entriesFile);
    const idx = entries.findIndex((e) => e.id === id);
    if (idx < 0) {
      throw cbError('CB_MEMORY_NOT_FOUND', 'memoryReview', String(id), `no existe un recuerdo con id ${id} en scope "${targetScope}".`);
    }
    const prev = entries[idx];
    const now = new Date().toISOString();
    const updated = { ...prev, updatedAt: now };
    if (action === 'mark_reviewed') {
      updated.status = 'active';
      updated.reviewedAt = now;
    } else if (action === 'archive') {
      updated.status = 'archived';
    } else if (action === 'supersede') {
      updated.status = 'superseded';
      updated.supersedes = params.supersededBy || null;
    }
    entries[idx] = updated;
    writeStore(paths, entries);
    return { action, entry: decorateEntry(updated, projectDir, options) };
  });
}

export function memorySessionSummary(projectDir = process.cwd(), input = {}, options = {}) {
  const sections = [];
  if (typeof input.content === 'string' && input.content.trim()) {
    sections.push(input.content.trim());
  } else {
    if (input.goal) sections.push(`Objetivo: ${String(input.goal).trim()}`);
    if (Array.isArray(input.decisions) && input.decisions.length) sections.push(`Decisiones: ${input.decisions.join(' | ')}`);
    if (Array.isArray(input.discoveries) && input.discoveries.length) sections.push(`Hallazgos: ${input.discoveries.join(' | ')}`);
    if (Array.isArray(input.accomplished) && input.accomplished.length) sections.push(`Completado: ${input.accomplished.join(' | ')}`);
    if (Array.isArray(input.nextSteps) && input.nextSteps.length) sections.push(`Siguientes pasos: ${input.nextSteps.join(' | ')}`);
  }
  const content = sections.join('\n') || `Resumen automatico de sesion (${new Date().toISOString()}).`;
  const reason = input.reason ? String(input.reason).trim().toLowerCase().replace(/[^a-z0-9_-]/g, '-') : 'latest';
  return memorySave(
    projectDir,
    {
      title: input.title || `Resumen de sesion (${reason})`,
      content,
      type: 'session_summary',
      scope: 'project',
      topic_key: `session/${reason}`,
      files: Array.isArray(input.files) ? input.files : [],
      tags: ['session', reason],
    },
    options
  );
}

export function memoryStats(projectDir = process.cwd(), options = {}) {
  const projectEntries = loadScopes(projectDir, 'project', options);
  const personalEntries = loadScopes(projectDir, 'personal', options);
  const all = [...projectEntries, ...personalEntries];
  const byType = {};
  for (const e of all) byType[e.type] = (byType[e.type] || 0) + 1;
  return {
    total: all.length,
    project: projectEntries.length,
    personal: personalEntries.length,
    active: all.filter((e) => e.status === 'active').length,
    needsReview: all.filter((e) => e.lifecycle === 'needs_review').length,
    archived: all.filter((e) => e.status === 'archived').length,
    superseded: all.filter((e) => e.status === 'superseded').length,
    byType,
  };
}

export function memoryContext(projectDir = process.cwd(), params = {}, options = {}) {
  const limit = Math.max(1, Math.min(20, Number((params && params.limit) || 6)));
  const projectEntries = loadScopes(projectDir, 'project', options);
  const personalEntries = loadScopes(projectDir, 'personal', options);

  const summaries = projectEntries
    .filter((e) => e.type === 'session_summary' && e.status === 'active')
    .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
  const recentDecisions = projectEntries
    .filter((e) => e.type !== 'session_summary' && e.status === 'active')
    .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)))
    .slice(0, limit);
  const preferences = personalEntries
    .filter((e) => e.type === 'preference' && e.status === 'active')
    .slice(0, 5);
  const needsReview = [...projectEntries, ...personalEntries].filter((e) => e.lifecycle === 'needs_review');

  return {
    total: projectEntries.length + personalEntries.length,
    active: [...projectEntries, ...personalEntries].filter((e) => e.status === 'active').length,
    needsReview: needsReview.length,
    latestSummary: summaries[0] ? { id: summaries[0].id, title: summaries[0].title, content: summaries[0].content, updatedAt: summaries[0].updatedAt } : null,
    recentDecisions: recentDecisions.map((e) => ({
      id: e.id,
      type: e.type,
      title: e.title,
      topic_key: e.topic_key,
      lifecycle: e.lifecycle,
      staleReason: e.staleReason,
    })),
    preferences: preferences.map((e) => ({ id: e.id, title: e.title, content: e.content })),
  };
}

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { cbError, writeAtomic } from './fsutil.js';
import { scanSuspicious } from './guard.js';
import * as slop from './slop.js';

export const LEAN_MODES = ['auto', 'lite', 'full', 'ultra', 'off'];
const EXPLICIT_MODES = new Set(LEAN_MODES);

const DEFAULT_MAP_BUDGET = 1800;
const MAX_SCAN_FILES = 4000;
const SRC_EXT = /\.(py|js|jsx|mjs|cjs|ts|tsx|go|rs|rb|java|kt|php|swift|cs)$/i;
const SKIP_DIR = /(^|\/)(node_modules|\.git|dist|build|out|vendor|venv|\.venv|__pycache__|coverage|\.next|\.nuxt|target|migrations|versions|fixtures|tests?|__tests__|specs?|contextbase|\.worktrees|\.opencode|\.kilo|\.kilocode|\.claude|\.cursor|\.gemini|\.agents)(\/|$)/i;
const SKIP_FILE = /(^|\/)(test_[^/]*|[^/]*(_test|\.test|\.spec|\.gen|\.min|\.d)\.[a-z]+)$/i;
const SHARED_DIR = /(util|helper|lib|common|shared|service|component|hook|core|model|schema|api|src)/i;
const IDENT_NAME = /^(?:type\s+)?(?:[\w$]+\s+as\s+)?([A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)?)$/;

const SYMBOL_PATTERNS = {
  py: [/^(?:async\s+)?def\s+([A-Za-z]\w*)/gm, /^class\s+([A-Za-z]\w*)/gm],
  js: [
    /^export\s+(?:default\s+)?(?:async\s+)?(?:function\*?|class|const|let|var|interface|type|enum)\s+([A-Za-z_$][\w$]*)/gm,
    /^export\s*\{([^}]*)\}/gm,
  ],
  go: [/^func\s+(?:\([^)]*\)\s*)?([A-Z]\w*)/gm, /^type\s+([A-Z]\w*)/gm],
  rs: [/^pub\s+(?:async\s+)?(?:fn|struct|enum|trait|type)\s+(\w+)/gm],
  rb: [/^\s*(?:def|class|module)\s+([A-Za-z][\w.]*)/gm],
  jvm: [/^\s*(?:public\s+)?(?:static\s+)?(?:final\s+)?(?:class|interface|enum|record)\s+(\w+)/gm],
};

const EXT_LANG = {
  py: 'py',
  js: 'js', jsx: 'js', mjs: 'js', cjs: 'js', ts: 'js', tsx: 'js',
  go: 'go',
  rs: 'rs',
  rb: 'rb',
  java: 'jvm', kt: 'jvm', swift: 'jvm', cs: 'jvm', php: 'jvm',
};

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

function projectLeanFile(projectDir) {
  return path.join(path.resolve(projectDir || process.cwd()), 'contextbase', 'lean-mode.json');
}

function globalLeanFile(options = {}) {
  return path.join(resolveHome(options), '.contextbase', 'lean-mode.json');
}

function readModeJson(file) {
  try {
    if (!fs.existsSync(file)) return null;
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (parsed && typeof parsed === 'object' && EXPLICIT_MODES.has(String(parsed.mode || '').toLowerCase())) {
      return { mode: String(parsed.mode).toLowerCase(), updatedAt: parsed.updatedAt || null };
    }
  } catch {}
  return null;
}

export function normalizeLeanMode(raw) {
  const value = String(raw || '').trim().toLowerCase();
  return EXPLICIT_MODES.has(value) ? value : null;
}

export function getLeanMode(projectDir = process.cwd(), options = {}) {
  if (!isHomeDir(projectDir, options)) {
    const local = readModeJson(projectLeanFile(projectDir));
    if (local) return local.mode;
  }
  const globalCfg = readModeJson(globalLeanFile(options));
  if (globalCfg) return globalCfg.mode;
  return 'auto';
}

export function setLeanMode(projectDir = process.cwd(), mode, options = {}) {
  const norm = normalizeLeanMode(mode);
  if (!norm) {
    throw cbError('CB_USAGE', 'lean.setMode', String(mode), `modo invalido "${mode}" (usa: ${LEAN_MODES.join('|')}).`);
  }
  const useGlobal = Boolean(options.global) || isHomeDir(projectDir, options);
  const file = useGlobal ? globalLeanFile(options) : projectLeanFile(projectDir);
  const record = { mode: norm, scope: useGlobal ? 'global' : 'project', updatedAt: new Date().toISOString() };
  fs.mkdirSync(path.dirname(file), { recursive: true });
  writeAtomic(file, JSON.stringify(record, null, 2) + '\n');
  return record;
}

/**
 * Resuelve el modo Lean efectivo. En "auto" adapta la disciplina a la tarea y especialistas.
 */
export function resolveEffectiveLeanMode(projectDir = process.cwd(), options = {}) {
  const configured = normalizeLeanMode(options.mode) || getLeanMode(projectDir, options);
  if (configured !== 'auto') {
    return { configured, effective: configured, boundaryNote: '' };
  }
  const task = String(options.taskText || '').toLowerCase();
  const specialistIds = Array.isArray(options.specialists)
    ? options.specialists.map((s) => (typeof s === 'string' ? s : s && s.id)).filter(Boolean)
    : [];

  const overEngineeringSignal = /\b(abstraccion|framework|plugin system|factory|arquitectura completa|reescribir todo|over-?engineer|boilerplate)\b/i.test(task);
  const effective = overEngineeringSignal ? 'ultra' : 'full';
  const keepBoundaries = specialistIds.some((id) => id === 'microservices' || id === 'database' || id === 'security');
  const boundaryNote = keepBoundaries
    ? 'Mantener las fronteras explicitas entre servicios, migraciones y validacion de datos.'
    : '';
  return { configured: 'auto', effective, boundaryNote };
}

/**
 * Escalera minimalista de 7 escalones (reemplazo nativo de Ponytail).
 */
export function buildLeanInstructions(mode = 'full', options = {}) {
  const norm = normalizeLeanMode(mode) || 'full';
  if (norm === 'off') return '';

  const resolved = norm === 'auto'
    ? resolveEffectiveLeanMode(options.projectDir || process.cwd(), {
        mode: 'auto',
        taskText: options.taskText || '',
        specialists: options.specialists || [],
      })
    : { configured: norm, effective: norm, boundaryNote: options.boundaryNote || '' };

  const lines = [
    `## Disciplina Lean (${resolved.configured === 'auto' ? `auto -> ${resolved.effective}` : resolved.effective})`,
    'Escalera de decision (toma el primer escalon que resuelva el problema):',
    '1. Debe existir? Omite funciones u opciones no pedidas y dilo en una linea.',
    '2. Ya existe en el codigo? Reutiliza antes de escribir (mira el mapa de abajo).',
    '3. Lo resuelve la libreria estandar? Usala.',
    '4. Lo cubre una capacidad nativa de la plataforma? Usala.',
    '5. Lo cubre una dependencia ya instalada? No agregues paquetes por pocas lineas.',
    '6. Cabe en una linea clara? Escribela asi.',
    '7. Solo entonces escribe el minimo codigo completo (incluye callers y prueba para logica no trivial).',
    'Nunca recortes: validacion en fronteras, manejo de errores, seguridad, accesibilidad ni pruebas necesarias.',
    'Todo atajo con limite conocido lleva comentario: `shortcut: <limite>, <cuando actualizar>`.',
  ];

  if (resolved.effective === 'lite') {
    lines.push('Nivel lite: implementa lo pedido e indica en una linea si existe una opcion mas simple.');
  } else if (resolved.effective === 'ultra') {
    lines.push('Nivel ultra: cuestiona primero cualquier requisito no justificado antes de escribir codigo.');
  }
  if (resolved.boundaryNote) lines.push(resolved.boundaryNote);

  if (options.codebaseMap && String(options.codebaseMap).trim()) {
    lines.push('');
    lines.push(String(options.codebaseMap).trim());
  }
  return lines.join('\n');
}

function listFilesForMap(root) {
  try {
    const out = execFileSync('git', ['ls-files'], {
      cwd: root,
      encoding: 'utf8',
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 3000,
    });
    const tracked = out.split(/\r?\n/).filter(Boolean).slice(0, MAX_SCAN_FILES * 5);
    if (tracked.length) return tracked;
  } catch {}

  const out = [];
  function walk(dir, depth) {
    if (depth > 6 || out.length > MAX_SCAN_FILES * 5) return;
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const ent of entries) {
      if (ent.name.startsWith('.') && ent.name !== '.github') continue;
      const full = path.join(dir, ent.name);
      const rel = path.relative(root, full).replace(/\\/g, '/');
      if (ent.isDirectory()) {
        if (!SKIP_DIR.test(rel + '/')) walk(full, depth + 1);
      } else if (ent.isFile()) {
        out.push(rel);
      }
    }
  }
  walk(root, 0);
  return out;
}

function extractSymbols(file, text) {
  const ext = path.extname(file).slice(1).toLowerCase();
  const lang = EXT_LANG[ext];
  if (!lang) return [];
  const names = [];
  for (const re of SYMBOL_PATTERNS[lang] || []) {
    re.lastIndex = 0;
    for (const m of text.matchAll(re)) {
      const group = String(m[1] || '');
      for (const raw of group.split(',')) {
        const hit = raw.trim().match(IDENT_NAME);
        const name = hit ? hit[1] : '';
        if (name && !name.startsWith('_') && !names.includes(name)) names.push(name);
      }
    }
  }
  return names;
}

/**
 * Mapa instantaneo de simbolos exportados/publicos por carpeta para fomentar reutilizacion.
 */
export function buildCodebaseMap(projectDir = process.cwd(), options = {}) {
  const root = path.resolve(projectDir);
  const budget = Math.max(300, Number(options.budget || DEFAULT_MAP_BUDGET));
  const files = listFilesForMap(root)
    .map((f) => String(f).replace(/\\/g, '/'))
    .filter((f) => SRC_EXT.test(f) && !SKIP_DIR.test(f) && !SKIP_FILE.test(f))
    .slice(0, MAX_SCAN_FILES)
    .sort((a, b) => (Number(SHARED_DIR.test(b)) - Number(SHARED_DIR.test(a))) || a.localeCompare(b));

  const dirs = new Map();
  for (const rel of files) {
    const abs = path.join(root, rel);
    let text = '';
    try {
      const st = fs.lstatSync(abs);
      if (!st.isFile() || st.size > 256 * 1024) continue;
      text = fs.readFileSync(abs, 'utf8').slice(0, 65536);
    } catch {
      continue;
    }
    const symbols = extractSymbols(rel, text);
    if (!symbols.length) continue;
    const dir = path.dirname(rel) === '.' ? '.' : path.dirname(rel);
    if (!dirs.has(dir)) dirs.set(dir, []);
    dirs.get(dir).push(symbols);
  }

  const lines = [];
  let used = 0;
  let skipped = 0;
  for (const [dir, perFile] of dirs) {
    const names = Array.from(new Set(perFile.flatMap((list) => list.slice(0, perFile.length > 8 ? 1 : 3))));
    const line = `${dir}/: ${names.slice(0, 30).join(', ')}${names.length > 30 ? ', ...' : ''}`;
    if (used + line.length > budget) {
      skipped += 1;
      continue;
    }
    lines.push(line);
    used += line.length + 1;
  }
  if (!lines.length) return '';
  return [
    'Mapa de reutilizacion (lo que ya existe en el proyecto):',
    ...lines,
    ...(skipped ? [`(${skipped} carpeta(s) adicional(es) omitida(s) por presupuesto)`] : []),
  ].join('\n');
}

export function refreshCodebaseMap(projectDir = process.cwd(), options = {}) {
  const root = path.resolve(projectDir);
  if (isHomeDir(root, options)) return { updated: false, skipped: 'home-directory', map: '' };
  const mapFile = path.join(root, 'contextbase', 'codebase-map.txt');
  const map = buildCodebaseMap(root, options);
  const content = map ? map + '\n' : '';
  let prev = null;
  try {
    if (fs.existsSync(mapFile)) prev = fs.readFileSync(mapFile, 'utf8');
  } catch {}
  if (prev === content) return { updated: false, file: mapFile, map };
  fs.mkdirSync(path.dirname(mapFile), { recursive: true });
  writeAtomic(mapFile, content);
  return { updated: true, file: mapFile, map };
}

function escapeRegex(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function parseShortcutComment(text, markerRe) {
  const m = text.match(markerRe);
  if (!m) return null;
  const raw = String(m[2] || '').trim();
  const parts = raw.split(',').map((p) => p.trim()).filter(Boolean);
  const summary = parts[0] || raw;
  const ceiling = parts[0] || null;
  const upgrade = parts.length >= 2 ? parts.slice(1).join(', ') : null;
  return {
    marker: m[1].toLowerCase(),
    text: raw,
    summary,
    ceiling,
    upgrade,
    noTrigger: !upgrade,
  };
}

function scanDebtFiles(root, markerRe) {
  const hits = [];
  let usedGit = false;
  if (fs.existsSync(path.join(root, '.git'))) {
    try {
      const pattern = markerRe.source;
      const out = execFileSync('git', ['grep', '--no-color', '-nE', pattern], {
        cwd: root,
        encoding: 'utf8',
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'ignore'],
        timeout: 5000,
      });
      usedGit = true;
      for (const line of out.split(/\r?\n/)) {
        const match = line.match(/^([^:]+):(\d+):(.*)$/);
        if (!match) continue;
        const file = match[1].replace(/\\/g, '/');
        if (file.startsWith('contextbase/')) continue;
        hits.push({ file, line: Number(match[2]), text: match[3] });
      }
    } catch (err) {
      // git grep devuelve codigo 1 cuando no hay coincidencias (no es error).
      if (err && err.status === 1) usedGit = true;
    }
  }
  if (!usedGit) {
    const files = listFilesForMap(root);
    for (const rel of files) {
      if (!SRC_EXT.test(rel)) continue;
      const abs = path.join(root, rel);
      let content = '';
      try {
        const st = fs.statSync(abs);
        if (!st.isFile() || st.size > 512 * 1024) continue;
        content = fs.readFileSync(abs, 'utf8');
      } catch {
        continue;
      }
      const lines = content.split(/\r?\n/);
      for (let i = 0; i < lines.length; i += 1) {
        if (markerRe.test(lines[i])) hits.push({ file: rel.replace(/\\/g, '/'), line: i + 1, text: lines[i] });
      }
    }
  }
  return hits;
}

/**
 * Libro de deuda tecnica: recolecta comentarios `shortcut:` (y legado `ponytail:`).
 */
export function scanDebt(projectDir = process.cwd(), options = {}) {
  const root = path.resolve(projectDir);
  const custom = options.marker ? String(options.marker).trim() : '';
  const markerToken = custom ? escapeRegex(custom) : '(shortcut|ponytail)';
  const markerRe = new RegExp(`(?:#|//|/\\*)\\s*${markerToken}:\\s*(.+)$`, 'i');
  const rawMarkerRe = custom
    ? new RegExp(`(#|//|/\\*)\\s*(${escapeRegex(custom)}):\\s*(.+)$`, 'i')
    : /(#|\/\/|\/\*)\s*(shortcut|ponytail):\s*(.+)$/i;

  const hits = scanDebtFiles(root, markerRe);
  const entries = [];
  for (const h of hits) {
    const parsed = parseShortcutComment(h.text, custom ? new RegExp(`(${escapeRegex(custom)}):\\s*(.+)$`, 'i') : /(shortcut|ponytail):\s*(.+)$/i);
    if (!parsed) continue;
    entries.push({
      file: h.file,
      line: h.line,
      marker: parsed.marker,
      summary: parsed.summary,
      ceiling: parsed.ceiling,
      upgrade: parsed.upgrade,
      noTrigger: parsed.noTrigger,
    });
  }
  void rawMarkerRe;

  const noTriggerCount = entries.filter((e) => e.noTrigger).length;
  const result = {
    marker: custom || 'shortcut|ponytail',
    total: entries.length,
    noTrigger: noTriggerCount,
    entries,
  };

  if (options.save && !isHomeDir(root, options)) {
    const debtFile = path.join(root, 'contextbase', 'debt.md');
    fs.mkdirSync(path.dirname(debtFile), { recursive: true });
    writeAtomic(debtFile, renderDebt(result) + '\n');
    result.savedTo = 'contextbase/debt.md';
  }
  return result;
}

export function renderDebt(result) {
  const r = result || { total: 0, noTrigger: 0, entries: [], marker: 'shortcut|ponytail' };
  const lines = ['# Libro de Deuda Tecnica (Atajos)', ''];
  if (!r.entries.length) {
    lines.push('Sin marcadores de atajo. Libro limpio.');
    return lines.join('\n');
  }
  const byFile = new Map();
  for (const e of r.entries) {
    if (!byFile.has(e.file)) byFile.set(e.file, []);
    byFile.get(e.file).push(e);
  }
  for (const [file, list] of byFile) {
    lines.push(`## ${file}`);
    for (const e of list) {
      const tag = e.noTrigger ? ' [no-trigger]' : '';
      lines.push(`- ${e.file}:${e.line} (${e.marker})${tag}: ${e.summary}${e.upgrade ? ` -> upgrade: ${e.upgrade}` : ''}`);
    }
    lines.push('');
  }
  lines.push(`${r.total} marcadores, ${r.noTrigger} sin trigger.`);
  return lines.join('\n');
}

function findLongFunctions(content, threshold = 140) {
  const lines = content.split(/\r?\n/);
  const hits = [];
  for (let i = 0; i < lines.length; i += 1) {
    const fnMatch = lines[i].match(/^\s*(?:export\s+)?(?:async\s+)?function\s+([A-Za-z_$][\w$]*)\s*\(/);
    if (!fnMatch) continue;
    let depth = 0;
    let opened = false;
    for (let j = i; j < lines.length; j += 1) {
      for (const ch of lines[j]) {
        if (ch === '{') { depth += 1; opened = true; }
        else if (ch === '}') depth -= 1;
      }
      if (opened && depth <= 0) {
        const span = j - i + 1;
        if (span > threshold) hits.push({ name: fnMatch[1], line: i + 1, lines: span });
        break;
      }
    }
  }
  return hits;
}

function findUnusedPackageDeps(root, allSourceText) {
  const pkgFile = path.join(root, 'package.json');
  if (!fs.existsSync(pkgFile)) return [];
  let pkg;
  try {
    pkg = JSON.parse(fs.readFileSync(pkgFile, 'utf8'));
  } catch {
    return [];
  }
  const deps = Object.keys(pkg.dependencies || {});
  if (!deps.length) return [];
  const scriptsText = Object.values(pkg.scripts || {}).join(' ');
  const combined = `${allSourceText}\n${scriptsText}`;
  const unused = [];
  for (const dep of deps) {
    const escaped = escapeRegex(dep);
    const re = new RegExp(`(?:from\\s+['"]${escaped}(?:/|['"])|require\\s*\\(\\s*['"]${escaped}(?:/|['"])|\\b${escaped}\\b)`);
    if (!re.test(combined)) unused.push(dep);
  }
  return unused;
}

/**
 * Auditoria estatica determinista (seguridad, deuda, slop, archivos grandes, deps sin uso).
 */
export function auditCodebase(projectDir = process.cwd(), options = {}) {
  const root = path.resolve(projectDir);
  const scope = String(options.scope || 'repo').toLowerCase();
  const mustFix = [];
  const shouldFix = [];
  const niceToHave = [];

  const files = listFilesForMap(root)
    .map((f) => String(f).replace(/\\/g, '/'))
    .filter((f) => SRC_EXT.test(f) && !SKIP_DIR.test(f));

  const sourceChunks = [];
  const existingTests = new Set(
    listFilesForMap(root)
      .map((f) => path.basename(String(f)).toLowerCase())
      .filter((b) => /\.(test|spec)\.[a-z0-9]+$/i.test(b) || /^test_.*\.py$/i.test(b) || /_test\.go$/i.test(b))
  );

  for (const rel of files) {
    if (SKIP_FILE.test(rel)) continue;
    const abs = path.join(root, rel);
    let text = '';
    try {
      const st = fs.statSync(abs);
      if (!st.isFile() || st.size > 1024 * 1024) continue;
      text = fs.readFileSync(abs, 'utf8');
    } catch {
      continue;
    }
    sourceChunks.push(text);

    // Riesgos de seguridad
    const sus = scanSuspicious(text);
    if (sus.suspicious) {
      const realSecrets = sus.reasons.filter((r) => !/instruction override|exfil URL/i.test(r));
      if (realSecrets.length && !rel.startsWith('src/guard.js') && !rel.startsWith('src/scanner.js')) {
        mustFix.push({ category: 'security', file: rel, detail: `posible secreto o clave expuesta: ${realSecrets.join(', ')}` });
      }
    }
    if (/\bexecSync\s*\(\s*`[^`]*\$\{/.test(text)) {
      mustFix.push({ category: 'security', file: rel, detail: 'execSync con interpolacion de template literal (usar execFileSync con array).' });
    }
    if (/\beval\s*\(/.test(text) && !rel.includes('slop.js') && !rel.includes('lean.js') && !rel.includes('introspect.js') && !rel.includes('scenarios.js')) {
      mustFix.push({ category: 'security', file: rel, detail: 'uso de eval() detectado; revisar necesidad y superficie de riesgo.' });
    }

    // Mantenibilidad / Lean
    const lineCount = text.split(/\r?\n/).length;
    if (lineCount > 1200) {
      shouldFix.push({ category: 'lean', file: rel, detail: `archivo extenso (${lineCount} lineas); considerar dividir por responsabilidad.` });
    }
    const longFns = findLongFunctions(text);
    for (const fn of longFns.slice(0, 3)) {
      niceToHave.push({ category: 'lean', file: rel, line: fn.line, detail: `funcion "${fn.name}" con ${fn.lines} lineas.` });
    }

    // Cobertura de pruebas basica por nombre
    if (scope === 'repo' && /^src\/[^/]+\.[a-z]+$/i.test(rel)) {
      const stem = path.basename(rel, path.extname(rel)).toLowerCase();
      const hasTest = Array.from(existingTests).some((t) => t.startsWith(stem + '.') || t.includes(stem));
      if (!hasTest && lineCount > 80) {
        niceToHave.push({ category: 'test', file: rel, detail: 'sin archivo de prueba asociado evidente.' });
      }
    }
  }

  const unusedDeps = findUnusedPackageDeps(root, sourceChunks.join('\n'));
  for (const dep of unusedDeps) {
    shouldFix.push({ category: 'lean', file: 'package.json', detail: `dependencia "${dep}" sin referencia evidente en el codigo o scripts.` });
  }

  const debt = scanDebt(root);
  for (const e of debt.entries.filter((item) => item.noTrigger)) {
    shouldFix.push({ category: 'debt', file: e.file, line: e.line, detail: `marcador "${e.marker}:" sin criterio de upgrade (${e.summary}).` });
  }

  let slopRes = { findings: [], scanned: 0, empty: true };
  if (fs.existsSync(path.join(root, '.git'))) {
    try {
      slopRes = slop.scan(root, { base: options.base });
      for (const f of (slopRes.findings || []).slice(0, 10)) {
        shouldFix.push({ category: 'slop', file: f.file, line: f.line, detail: `[${f.rule}] ${f.detail}` });
      }
    } catch {}
  }

  const verdict = mustFix.length > 0 ? 'FIX_FIRST' : 'SHIP';
  const result = {
    scope,
    verdict,
    counts: { mustFix: mustFix.length, shouldFix: shouldFix.length, niceToHave: niceToHave.length },
    mustFix,
    shouldFix,
    niceToHave,
    debt: { total: debt.total, noTrigger: debt.noTrigger },
    slop: { findings: (slopRes.findings || []).length, scanned: slopRes.scanned || 0 },
    summary: `Auditoria (${scope}): ${verdict} | Must fix: ${mustFix.length} | Should fix: ${shouldFix.length} | Nice to have: ${niceToHave.length}`,
  };
  result.markdown = renderAuditMarkdown(result);
  return result;
}

function renderAuditMarkdown(r) {
  const lines = ['# Auditoria Estatica de Codigo (Lean)', '', r.summary, ''];
  const renderGroup = (title, items) => {
    if (!items.length) return;
    lines.push(`## ${title} (${items.length})`);
    for (const item of items.slice(0, 20)) {
      const loc = item.line ? `${item.file}:${item.line}` : item.file;
      lines.push(`- [${item.category}] ${loc} — ${item.detail}`);
    }
    lines.push('');
  };
  renderGroup('Must fix', r.mustFix);
  renderGroup('Should fix', r.shouldFix);
  renderGroup('Nice to have', r.niceToHave);
  if (!r.mustFix.length && !r.shouldFix.length && !r.niceToHave.length) {
    lines.push('Sin hallazgos. Codigo limpio.');
  }
  return lines.join('\n');
}

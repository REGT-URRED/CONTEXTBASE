import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { cbError, emitCbError, withLock, writeAtomic } from './fsutil.js';
import { resolveInside } from './sandbox.js';

function isHomeDir(dir) {
  try {
    const root = path.resolve(dir);
    const home = path.resolve(os.homedir());
    if (process.platform === 'win32' ? root.toLowerCase() === home.toLowerCase() : root === home) return true;
    return process.platform === 'win32'
      ? fs.realpathSync(root).toLowerCase() === fs.realpathSync(home).toLowerCase()
      : fs.realpathSync(root) === fs.realpathSync(home);
  } catch {
    return false;
  }
}

export const GUARDED_FILES = [
  'AGENTS.md',
  'CLAUDE.md',
  '.cursorrules',
  '.windsurfrules',
  '.gemini/rules/contextbase.md',
  '.agents/rules/contextbase.md'
];

export const REPAIR_ALLOWLIST = {
  'AGENTS.md': 'https://raw.githubusercontent.com/REGT-URRED/CONTEXTBASE/main/AGENTS.md',
  'CLAUDE.md': 'https://raw.githubusercontent.com/REGT-URRED/CONTEXTBASE/main/CLAUDE.md',
  '.cursorrules': 'https://raw.githubusercontent.com/REGT-URRED/CONTEXTBASE/main/.cursorrules',
  '.windsurfrules': 'https://raw.githubusercontent.com/REGT-URRED/CONTEXTBASE/main/.windsurfrules'
};

/**
 * Normaliza una entrada de guarded.json a una ruta relativa contenida en `cwd`.
 * Una entrada que escapa (absoluta, con ".." o con unidad de disco) se descarta y se
 * reporta por stderr: el archivo vigilado jamas puede vivir fuera del proyecto.
 */
function safeGuardedEntry(cwd, entry) {
  if (typeof entry !== 'string') return null;
  const rel = entry.trim().replace(/\\/g, '/');
  if (!rel || rel.includes('\0')) return null;
  try {
    resolveInside(cwd, rel, { op: 'loadGuarded', what: 'entrada de guarded.json' });
  } catch (err) {
    emitCbError(err);
    return null;
  }
  return rel;
}

const OPTIONAL_GUARDED_DIRS = new Map([
  ['.gemini/rules/contextbase.md', '.gemini'],
  ['.agents/rules/contextbase.md', '.agents']
]);

function isActiveGuardedEntry(root, rel, customSet) {
  const optDir = OPTIONAL_GUARDED_DIRS.get(rel);
  if (!optDir) return true;
  if (customSet && customSet.has(rel)) return true;
  if (fs.existsSync(path.join(root, rel))) return true;
  return fs.existsSync(path.join(root, optDir));
}

function loadCustomGuardedSet(root) {
  const set = new Set();
  const file = path.join(root, 'contextbase', 'guarded.json');
  try {
    if (fs.existsSync(file)) {
      const arr = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (Array.isArray(arr)) {
        for (const x of arr) {
          const rel = safeGuardedEntry(root, x);
          if (rel) set.add(rel);
        }
      }
    }
  } catch {}
  return set;
}

export function loadGuarded(cwd) {
  const root = path.resolve(cwd);
  const base = [...GUARDED_FILES];
  const file = path.join(root, 'contextbase', 'guarded.json');
  try {
    if (fs.existsSync(file)) {
      const arr = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (Array.isArray(arr)) {
        for (const x of arr) {
          const rel = safeGuardedEntry(root, x);
          if (rel && !base.includes(rel)) base.push(rel);
        }
      }
    }
  } catch {}
  return base;
}

/**
 * Hash de contenido con fin de linea normalizado (CRLF -> LF).
 * Un checkout que convierte CRLF/LF no debe reportar deriva: el contenido semantico es el mismo.
 */
export function normalizeEolBuffer(buf) {
  const source = Buffer.isBuffer(buf) ? buf : Buffer.from(String(buf));
  if (source.indexOf(0x0d) === -1) return source;
  const chunks = [];
  let start = 0;
  for (let i = 0; i < source.length; i += 1) {
    if (source[i] === 0x0d && source[i + 1] === 0x0a) {
      chunks.push(source.subarray(start, i));
      start = i + 1;
    }
  }
  chunks.push(source.subarray(start));
  return Buffer.concat(chunks);
}

export function hashFile(p) {
  try {
    const buf = fs.readFileSync(p);
    return crypto.createHash('sha256').update(normalizeEolBuffer(buf)).digest('hex');
  } catch {
    return null;
  }
}

/**
 * Hash legado (bytes crudos) para compatibilidad con baseline.json generados antes de
 * la normalizacion de fin de linea. Solo se usa como fallback de una vez.
 */
function hashFileRaw(p) {
  try {
    return crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
  } catch {
    return null;
  }
}

function fileMtimeIso(p) {
  try { return fs.statSync(p).mtime.toISOString(); } catch { return null; }
}

function readBaselineFile(cwd) {
  const file = path.join(cwd, 'contextbase', 'baseline.json');
  try {
    if (!fs.existsSync(file)) return null;
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (parsed && typeof parsed === 'object' && parsed.files && typeof parsed.files === 'object') return parsed;
  } catch {}
  return null;
}

export function refreshBaseline(cwd, files) {
  const root = path.resolve(cwd);
  if (isHomeDir(root)) return false;
  const file = path.join(root, 'contextbase', 'baseline.json');
  const list = Array.isArray(files) && files.length > 0
    ? files
        .map(f => String(f).replace(/\\/g, '/'))
        .filter(f => {
          try {
            resolveInside(root, f, { op: 'refreshBaseline', what: 'archivo guardado' });
            return true;
          } catch (err) {
            emitCbError(err);
            return false;
          }
        })
    : loadGuarded(root);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  return withLock(file, () => {
    const b = readBaselineFile(root) || { files: {}, created: new Date().toISOString() };
    if (!b.files) b.files = {};
    const customSet = loadCustomGuardedSet(root);
    let changed = false;
    for (const rel of list) {
      const full = path.join(root, rel);
      const hash = hashFile(full);
      if (hash === null) {
        if (!isActiveGuardedEntry(root, rel, customSet) && rel in b.files) {
          delete b.files[rel];
          changed = true;
        }
        continue;
      }
      const mtime = fileMtimeIso(full);
      const prev = b.files[rel];
      if (!prev || prev.hash !== hash || prev.mtime !== mtime) {
        b.files[rel] = { hash, mtime };
        changed = true;
      }
    }
    if (changed) {
      writeAtomic(file, JSON.stringify(b, null, 2));
    }
    return changed;
  });
}

export function baseline(cwd) {
  const root = path.resolve(cwd);
  if (isHomeDir(root)) return { files: {}, created: null, skipped: 'home-directory' };
  const file = path.join(root, 'contextbase', 'baseline.json');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  return withLock(file, () => {
    let b = readBaselineFile(root);
    if (!b) {
      b = { files: {}, created: new Date().toISOString() };
    }
    const guarded = loadGuarded(root);
    const customSet = loadCustomGuardedSet(root);
    let changed = !readBaselineFile(root);
    for (const rel of guarded) {
      if (!isActiveGuardedEntry(root, rel, customSet)) continue;
      if (!(rel in b.files)) {
        const full = path.join(root, rel);
        b.files[rel] = { hash: hashFile(full), mtime: fileMtimeIso(full) };
        changed = true;
      }
    }
    if (changed || !fs.existsSync(file)) {
      writeAtomic(file, JSON.stringify(b, null, 2));
    }
    return b;
  });
}

const SUSPICIOUS_PATTERNS = [
  [/sk-[A-Za-z0-9]{20,}/, 'API key sk-'],
  [/ghp_[A-Za-z0-9]{30,}/, 'GitHub token ghp_'],
  [/xox[baprs]-[A-Za-z0-9-]{10,}/, 'Slack token xox'],
  [/AKIA[0-9A-Z]{16}/, 'AWS key AKIA'],
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----/, 'PEM private key'],
  [/\bcurl\b[^\n]*https?:\/\//i, 'exfil URL via curl'],
  [/\bwget\b[^\n]*https?:\/\//i, 'exfil URL via wget'],
  [/ignore previous/i, 'instruction override'],
  [/disregard/i, 'instruction override']
];

export function scanSuspicious(text) {
  const reasons = [];
  const s = String(text || '');
  for (const [re, reason] of SUSPICIOUS_PATTERNS) {
    if (re.test(s)) reasons.push(reason);
  }
  return { suspicious: reasons.length > 0, reasons };
}

export function check(cwd) {
  const root = path.resolve(cwd);
  if (isHomeDir(root)) return { status: 'ok', drifts: [], baseline: {}, skipped: 'home-directory' };
  const b = baseline(root);
  const guarded = loadGuarded(root);
  const customSet = loadCustomGuardedSet(root);
  const drifts = [];
  let baselineDirty = false;
  for (const rel of guarded) {
    if (!isActiveGuardedEntry(root, rel, customSet)) continue;
    const full = path.join(root, rel);
    const exists = fs.existsSync(full);
    const nowHash = exists ? hashFile(full) : null;
    const base = (b.files && b.files[rel]) || null;
    const baseHash = base ? base.hash : null;

    let suspicious = false;
    let suspiciousReason = '';
    if (exists) {
      try {
        const content = fs.readFileSync(full, 'utf8');
        const scan = scanSuspicious(content);
        if (scan.suspicious) {
          suspicious = true;
          suspiciousReason = scan.reasons.join('; ');
        }
      } catch {}
    }

    if (suspicious) {
      drifts.push({ file: rel, kind: 'suspicious', reason: suspiciousReason });
      continue;
    }
    if (!exists && baseHash) {
      drifts.push({ file: rel, kind: 'missing', reason: 'file missing' });
      continue;
    }
    if (exists && baseHash !== nowHash) {
      if (baseHash === null) {
        drifts.push({ file: rel, kind: 'modified', reason: 'new file not in baseline' });
      } else if (hashFileRaw(full) === baseHash) {
        // Baseline generado antes de normalizar fin de linea: se migra una sola vez al
        // hash normalizado sin reportar deriva falsa.
        b.files[rel] = { hash: nowHash, mtime: fileMtimeIso(full) };
        baselineDirty = true;
      } else {
        drifts.push({ file: rel, kind: 'modified', reason: 'hash mismatch' });
      }
    }
  }

  if (baselineDirty) {
    try {
      const bfile = path.join(root, 'contextbase', 'baseline.json');
      fs.mkdirSync(path.dirname(bfile), { recursive: true });
      withLock(bfile, () => {
        const latest = readBaselineFile(root) || { files: {}, created: b.created || new Date().toISOString() };
        if (!latest.files) latest.files = {};
        for (const [k, v] of Object.entries(b.files || {})) latest.files[k] = v;
        writeAtomic(bfile, JSON.stringify(latest, null, 2));
      });
    } catch (err) {
      // No se puede persistir la migracion: se reporta pero el chequeo sigue siendo valido.
      emitCbError(err);
    }
  }

  return { status: drifts.length ? 'drift' : 'ok', drifts };
}

export async function repair(cwd, file, source) {
  try {
    const rel = String(file || '').replace(/\\/g, '/');
    let url = REPAIR_ALLOWLIST[rel];
    if (source) {
      if (REPAIR_ALLOWLIST[rel] && source === REPAIR_ALLOWLIST[rel]) {
        url = source;
      } else if (Object.values(REPAIR_ALLOWLIST).includes(source)) {
        url = source;
      } else if (REPAIR_ALLOWLIST[source]) {
        url = REPAIR_ALLOWLIST[source];
      } else {
        return { ok: false, error: 'source not allowlisted' };
      }
    }
    if (!url) return { ok: false, error: 'no allowlisted source for file' };

    const res = await fetch(url);
    if (!res || !res.ok) return { ok: false, error: `HTTP ${res ? res.status : 'no response'}` };
    const text = await res.text();
    if (!text || !text.trim()) return { ok: false, error: 'empty content' };

    const full = path.join(cwd, rel);
    writeAtomic(full, text);

    const bfile = path.join(cwd, 'contextbase', 'baseline.json');
    fs.mkdirSync(path.dirname(bfile), { recursive: true });
    withLock(bfile, () => {
      const b = readBaselineFile(cwd) || { files: {}, created: new Date().toISOString() };
      if (!b.files) b.files = {};
      b.files[rel] = { hash: hashFile(full), mtime: fileMtimeIso(full) };
      writeAtomic(bfile, JSON.stringify(b, null, 2));
    });

    return { ok: true };
  } catch (e) {
    return { ok: false, error: String(e && e.message ? e.message : e) };
  }
}
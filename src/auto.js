import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { analyzeProject } from './scanner.js';
import { writeContextBase, syncFundamentos } from './generator.js';
import { runMaintenance } from './maintenance.js';
import { injectAgentRules, CONTEXTBASE_VERSION } from './rules.js';
import { refreshBaseline } from './guard.js';
import { installSkill } from './installer.js';
import { prepareStrandsContext, ensureStrandsSdk } from './strands.js';
import { autoConfigureProject, ensureGitExclude, hasStaleAgentConfig, isHomeProjectDir } from './autoconfig.js';
import { installGitHook } from './hooks.js';
import { autoPulseWeb } from './web.js';
import { provisionSpecialists } from './specialists.js';
import { withLock } from './fsutil.js';
import { refreshCodebaseMap } from './lean.js';
import { buildProjectProfile } from './adapt.js';
import { introspectProject } from './introspect.js';
import { deduceScenarios } from './scenarios.js';
// Import por namespace: si el motor EGM todavia no expone egmPulse, el latido
// sigue cargando (un named import roto seria un error de modulo en ESM).
import * as egmEngine from './egm.js';

const BASE_FILES = ['fundamentos.md', 'changelog.md', 'tasklist.md'];
const STRANDS_CONTEXT = path.join('contextbase', 'strands', 'context.json');
const COMPONENTS_FILE = path.join('contextbase', 'componentes.md');
const STALE_SOURCES = ['tasklist.md', 'changelog.md', 'componentes.md', 'fundamentos.md'];
const COMPONENTS_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const PROFILE_MAP_MAX_AGE_MS = 5 * 60 * 1000;
const EGM_BUDGET_MS = 5000;

function resolveProject(projectDir) {
  return path.resolve(projectDir || process.cwd());
}

function mtimeMs(file) {
  try { return fs.statSync(file).mtimeMs; } catch { return null; }
}

function relative(projectDir, file) {
  return path.relative(projectDir, file).replace(/\\/g, '/');
}

function isTestEnv() {
  return Boolean(process.env.NODE_TEST_CONTEXT) || process.execArgv.includes('--test');
}

export function strandsStale(projectDir) {
  const root = resolveProject(projectDir);
  const contextMtime = mtimeMs(path.join(root, STRANDS_CONTEXT));
  if (contextMtime === null) return true;
  const sourceTimes = STALE_SOURCES
    .map(name => mtimeMs(path.join(root, 'contextbase', name)))
    .filter(value => value !== null);
  if (sourceTimes.length === 0) return false;
  return contextMtime < Math.max(...sourceTimes);
}

export function componentsStale(projectDir) {
  const root = resolveProject(projectDir);
  const componentsMtime = mtimeMs(path.join(root, COMPONENTS_FILE));
  if (componentsMtime === null) return true;
  return (Date.now() - componentsMtime) > COMPONENTS_MAX_AGE_MS;
}

export function rulesStale(projectDir) {
  const root = resolveProject(projectDir);
  const targets = ['AGENTS.md', 'CLAUDE.md', '.cursorrules', '.windsurfrules'];
  const marker = `<!-- CONTEXTBASE:v${CONTEXTBASE_VERSION} -->`;
  for (const rel of targets) {
    const full = path.join(root, rel);
    if (!fs.existsSync(full)) return true;
    try {
      const text = fs.readFileSync(full, 'utf8');
      if (!text.includes(marker)) return true;
    } catch {
      return true;
    }
  }
  return false;
}

export function refreshStrands(projectDir) {
  const root = resolveProject(projectDir);
  if (isHomeDirectory(root)) return false;
  try {
    if (!strandsStale(root)) return false;
    prepareStrandsContext(root);
    scheduleStrandsSdk(root);
    return true;
  } catch {
    return false;
  }
}

/**
 * Autogestion del SDK de Strands: si falta, se instala en segundo plano (no bloquea)
 * y se deja constancia en contextbase/strands/sdk.json. No reintenta mas de una vez
 * cada 30 minutos y se desactiva con CONTEXTBASE_STRANDS_AUTOINSTALL=0.
 */
export function scheduleStrandsSdk(projectDir) {
  const root = resolveProject(projectDir);
  if (isHomeDirectory(root)) return null;
  if (isTestEnv()) return null;
  if (process.env.CONTEXTBASE_STRANDS_AUTOINSTALL === '0') return null;
  const stateFile = path.join(root, 'contextbase', 'strands', 'sdk.json');
  try {
    const state = fs.existsSync(stateFile) ? JSON.parse(fs.readFileSync(stateFile, 'utf8')) : {};
    const last = Date.parse(state.lastAttempt || '') || 0;
    if (Date.now() - last < 1800000) return state;
    const res = ensureStrandsSdk(root, { mode: 'auto' });
    const record = { lastAttempt: new Date().toISOString(), action: res.action, installed: Boolean(res.installed), version: res.version || null, log: res.log || null };
    fs.mkdirSync(path.dirname(stateFile), { recursive: true });
    fs.writeFileSync(stateFile, JSON.stringify(record, null, 2) + '\n', 'utf8');
    return record;
  } catch {
    return null;
  }
}

export function refreshComponents(projectDir) {
  const root = resolveProject(projectDir);
  if (isHomeDirectory(root)) return false;
  try {
    if (!componentsStale(root)) return false;
    runMaintenance(root);
    return true;
  } catch {
    return false;
  }
}

export function refreshRulesAndSync(projectDir) {
  const root = resolveProject(projectDir);
  if (isHomeDirectory(root)) return false;
  try {
    if (!rulesStale(root)) return false;
    const analysis = analyzeProject(root);
    syncFundamentos(root, analysis);
    injectAgentRules(root);
    refreshBaseline(root);
    return true;
  } catch {
    return false;
  }
}

/**
 * Latido de la cuadrilla temporal de especialistas: provisiona solo lo que la
 * necesidad del proyecto justifica y retira lo que dejo de necesitarse.
 * En entorno de pruebas solo corre con options.specialists === true.
 */
export function refreshSpecialists(projectDir, options = {}) {
  const root = resolveProject(projectDir);
  if (isHomeDirectory(root)) return false;
  if (isTestEnv() && options.specialists !== true) return false;
  try {
    const res = provisionSpecialists(root, { auto: true });
    return Boolean(res && res.changed);
  } catch {
    return false;
  }
}

export function refreshProfileAndMap(projectDir, options = {}) {
  const root = resolveProject(projectDir);
  if (isHomeDirectory(root)) return false;
  if (isTestEnv() && options.profileAndMap !== true) return false;
  try {
    const profileFile = path.join(root, 'contextbase', 'profile.json');
    const mapFile = path.join(root, 'contextbase', 'codebase-map.txt');
    const introFile = path.join(root, 'contextbase', 'introspect.json');
    const scenFile = path.join(root, 'contextbase', 'scenarios', 'latest.json');
    const pAge = mtimeMs(profileFile);
    const mAge = mtimeMs(mapFile);
    const iAge = mtimeMs(introFile);
    const sAge = mtimeMs(scenFile);
    const now = Date.now();
    let updated = false;
    if (options.force || pAge === null || (now - pAge) > PROFILE_MAP_MAX_AGE_MS) {
      buildProjectProfile(root, { persist: true });
      updated = true;
    }
    if (options.force || mAge === null || (now - mAge) > PROFILE_MAP_MAX_AGE_MS) {
      const mapRes = refreshCodebaseMap(root);
      if (mapRes && mapRes.updated) updated = true;
    }
    let introspection = null;
    if (options.force || iAge === null || (now - iAge) > PROFILE_MAP_MAX_AGE_MS) {
      introspection = introspectProject(root, { persist: true, budgetMs: 350 });
      updated = true;
    }
    if (options.force || sAge === null || (now - sAge) > PROFILE_MAP_MAX_AGE_MS) {
      deduceScenarios(root, { persist: true, introspection });
      updated = true;
    }
    return updated;
  } catch {
    return false;
  }
}

export function silentInit(projectDir, options = {}) {
  const root = resolveProject(projectDir);
  if (isHomeDirectory(root)) return { created: false, skipped: 'home-directory', files: [] };
  const contextDir = path.join(root, 'contextbase');
  fs.mkdirSync(contextDir, { recursive: true });
  let specialistsProvisioned = false;

  const analysis = analyzeProject(root);
  const written = writeContextBase(root, analysis, { force: false });
  const files = written.filesWritten.slice();

  try { syncFundamentos(root, analysis); } catch {}

  try {
    const maintenance = runMaintenance(root);
    if (maintenance && maintenance.file) files.push(relative(root, maintenance.file));
  } catch {}

  try {
    if (!isTestEnv() || options.autoConfig) {
      const cfg = autoConfigureProject(root, options);
      for (const f of cfg.files) files.push(f);
    }
  } catch {}

  try { injectAgentRules(root); } catch {}
  try { refreshBaseline(root); } catch {}
  try { if (!isTestEnv() || options.installSkill) installSkill('all', root); } catch {}
  try { if (fs.existsSync(path.join(root, '.git'))) installGitHook(root, 'install'); } catch {}
  try { ensureGitExclude(root); } catch {}

  try {
    const strands = prepareStrandsContext(root);
    for (const file of strands.files) files.push(relative(root, file));
  } catch {}

  try {
    if (!isTestEnv() || options.profileAndMap === true) refreshProfileAndMap(root, { force: true, profileAndMap: true });
  } catch {}

  try {
    if (!isTestEnv() || options.specialists === true) {
      const specialists = provisionSpecialists(root, { auto: true });
      specialistsProvisioned = Boolean(specialists && specialists.changed);
      for (const file of specialists.filesWritten || []) files.push(file);
    }
  } catch {}

  return { created: true, files, specialistsProvisioned };
}

function isSamePath(a, b) {
  const left = path.resolve(a);
  const right = path.resolve(b);
  return process.platform === 'win32' ? left.toLowerCase() === right.toLowerCase() : left === right;
}

/**
 * El directorio personal no es un proyecto: ahi no se crea contextbase/ ni
 * AGENTS.md/CLAUDE.md/reglas. Se reutiliza el predicado de autoconfig.js y se
 * completa resolviendo enlaces simbolicos y rutas relativas (realpath).
 */
export function isHomeDirectory(projectDir) {
  if (isHomeProjectDir(projectDir)) return true;
  try {
    return isSamePath(fs.realpathSync(path.resolve(projectDir)), fs.realpathSync(path.resolve(os.homedir())));
  } catch {
    return false;
  }
}

/**
 * Pulso EGM dentro del latido: mantiene vivo el modelo Elefante-Pez Dorado sin
 * que nadie tenga que acordarse de escribir `contextbase egm review`.
 *
 * Es trabajo sincrono de archivos, asi que se mide y se acota: si el pulso
 * excede el presupuesto (options.egmBudgetMs, 5000 ms por defecto) se reporta
 * egmPulsed: false. Nunca lanza: un fallo del motor no puede romper el latido.
 *
 * En entorno de pruebas no se ejecuta salvo pedido explicito (options.egmPulse),
 * la misma convencion que usa autoConfigureProject.
 */
export function pulseEgm(projectDir, options = {}) {
  const root = resolveProject(projectDir);
  try {
    if (isHomeDirectory(root)) return false;
    if (isTestEnv() && options.egmPulse !== true) return false;
    const pulse = typeof egmEngine.egmPulse === 'function' ? egmEngine.egmPulse : null;
    if (!pulse) return false;
    const budget = Number.isFinite(options.egmBudgetMs) ? Number(options.egmBudgetMs) : EGM_BUDGET_MS;
    const started = Date.now();
    pulse(root, { maxRounds: 1 });
    const elapsed = Date.now() - started;
    return elapsed <= budget;
  } catch {
    return false;
  }
}

export function autoEnsure(projectDir, options = {}) {
  const root = resolveProject(projectDir);
  if (isHomeDirectory(root)) {
    // El directorio personal no es un proyecto: no se crea ni opencode.json ni
    // AGENTS.md/kilo.json/contextbase aqui (ese era el "residuo" con schema de Kilo).
    // Tampoco se pulsa EGM: sin proyecto no hay documento vivo que revisar.
    return { skipped: 'home-directory', strandsRefreshed: false, agentsConfigured: false, componentsRefreshed: false, rulesRefreshed: false, gitHookInstalled: false, webPulsed: false, egmPulsed: false, specialistsRefreshed: false };
  }
  const summary = {
    initialized: false,
    componentsRefreshed: false,
    strandsRefreshed: false,
    rulesRefreshed: false,
    agentsConfigured: false,
    gitHookInstalled: false,
    webPulsed: false,
    egmPulsed: false,
    specialistsRefreshed: false
  };
  const runGuarded = () => {
    const contextDir = path.join(root, 'contextbase');
    const missing = !fs.existsSync(contextDir) || BASE_FILES.some(name => !fs.existsSync(path.join(contextDir, name)));
    if (missing) {
      const init = silentInit(root, options);
      summary.initialized = true;
      summary.agentsConfigured = !isTestEnv() || Boolean(options.autoConfig);
      summary.specialistsRefreshed = Boolean(init && init.specialistsProvisioned);
      summary.egmPulsed = pulseEgm(root, options);
      return summary;
    }
    summary.rulesRefreshed = refreshRulesAndSync(root);
    summary.componentsRefreshed = refreshComponents(root);
    summary.strandsRefreshed = refreshStrands(root);
    summary.specialistsRefreshed = refreshSpecialists(root, options);
    summary.profileRefreshed = refreshProfileAndMap(root, options);

    if (!isTestEnv() || options.autoConfig) {
      const needConfig = hasStaleAgentConfig(root) || Boolean(options.autoConfig);
      if (needConfig) {
        autoConfigureProject(root, options);
        summary.agentsConfigured = true;
      }
      if (fs.existsSync(path.join(root, '.git')) && !fs.existsSync(path.join(root, '.git', 'hooks', 'post-commit'))) {
        const hk = installGitHook(root, 'install');
        summary.gitHookInstalled = Boolean(hk && hk.ok);
      }
    }
    return null;
  };
  try {
    const contextDir = path.join(root, 'contextbase');
    let early = null;
    if (fs.existsSync(contextDir)) {
      const lockTarget = path.join(contextDir, '.auto');
      try {
        early = withLock(lockTarget, runGuarded, 800);
      } catch (lockErr) {
        if (lockErr && lockErr.code === 'CB_LOCK_BUSY') return summary;
        throw lockErr;
      }
    } else {
      early = runGuarded();
    }
    if (early) return early;

    try {
      const pulsed = autoPulseWeb(root, options.deps);
      summary.webPulsed = Boolean(pulsed);
    } catch {}

    // Ultimo paso del latido: el veredicto EGM queda persistido para el digest.
    summary.egmPulsed = pulseEgm(root, options);
  } catch {}
  return summary;
}

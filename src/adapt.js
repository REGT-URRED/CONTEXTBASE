import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { writeAtomic } from './fsutil.js';
import { readJsonc } from './redundancy.js';
import { setJsoncPath } from './jsonc.js';
import { backupConfig, pickOpenCodeConfigPath, validateOpenCodePluginSource } from './autoconfig.js';
import { CONTEXTBASE_RULE_BLOCK, CONTEXTBASE_VERSION } from './rules.js';
import { OBSOLETE_SKILLS } from './installer.js';
import { detectSpecialistNeeds } from './specialists.js';
import { buildCodebaseMap, resolveEffectiveLeanMode, setLeanMode, normalizeLeanMode, scanDebt } from './lean.js';
import { classifyComplexity } from './sdd.js';
import { memorySearch, memoryContext } from './memory.js';
import { check as guardCheck } from './guard.js';
import { egmUnifiedVerify } from './egm.js';
import { introspectProject } from './introspect.js';
import { deduceScenarios, verifyScenarioCoverage } from './scenarios.js';
import {
  createBlueprint,
  getActiveBlueprint,
  gatePhase,
  advanceBlueprintPhase,
  recordBehaviorBaseline,
  verifyBehaviorBaseline,
  listBlueprints,
} from './blueprint.js';

const LEGACY_AGENT_RE = /^(gentle-orchestrator|cb-orchestrator|sdd-|jd-|review-|beads-)/i;
const LEGACY_MCP_NAMES = new Set(['engram', 'beads', 'opencode-beads', 'gentle-ai']);
const LEGACY_PLUGIN_RE = /(ponytail|beads|gentle-ai)/i;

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

function readJsonSafe(file) {
  try {
    if (!fs.existsSync(file)) return null;
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

function detectPackageManager(root) {
  if (fs.existsSync(path.join(root, 'pnpm-lock.yaml'))) return 'pnpm';
  if (fs.existsSync(path.join(root, 'yarn.lock'))) return 'yarn';
  if (fs.existsSync(path.join(root, 'bun.lockb')) || fs.existsSync(path.join(root, 'bun.lock'))) return 'bun';
  if (fs.existsSync(path.join(root, 'package-lock.json'))) return 'npm';
  if (fs.existsSync(path.join(root, 'uv.lock'))) return 'uv';
  if (fs.existsSync(path.join(root, 'poetry.lock'))) return 'poetry';
  if (fs.existsSync(path.join(root, 'pyproject.toml')) || fs.existsSync(path.join(root, 'requirements.txt'))) return 'pip';
  if (fs.existsSync(path.join(root, 'Cargo.toml'))) return 'cargo';
  if (fs.existsSync(path.join(root, 'go.mod'))) return 'go';
  if (fs.existsSync(path.join(root, 'pom.xml'))) return 'maven';
  if (fs.existsSync(path.join(root, 'build.gradle')) || fs.existsSync(path.join(root, 'build.gradle.kts'))) return 'gradle';
  if (fs.existsSync(path.join(root, 'composer.json'))) return 'composer';
  if (fs.existsSync(path.join(root, 'Gemfile'))) return 'bundler';
  if (fs.existsSync(path.join(root, 'package.json'))) return 'npm';
  return null;
}

function detectEcosystemsAndCommands(root, pm) {
  const ecosystems = [];
  const commands = { test: null, build: null, lint: null, typecheck: null, format: null, dev: null };
  let isMonorepo = false;
  let workspaces = [];

  const pkg = readJsonSafe(path.join(root, 'package.json'));
  if (pkg) {
    ecosystems.push('node');
    const scripts = pkg.scripts || {};
    const run = (name) => (!pm || pm === 'npm' ? `npm run ${name}` : `${pm} ${name}`);
    if (scripts.test) commands.test = pm === 'npm' || !pm ? 'npm test' : `${pm} test`;
    if (scripts.build) commands.build = run('build');
    if (scripts.lint) commands.lint = run('lint');
    if (scripts.typecheck) commands.typecheck = run('typecheck');
    if (scripts.format) commands.format = run('format');
    if (scripts.dev) commands.dev = run('dev');
    if (Array.isArray(pkg.workspaces)) { isMonorepo = true; workspaces = pkg.workspaces; }
    else if (pkg.workspaces && Array.isArray(pkg.workspaces.packages)) { isMonorepo = true; workspaces = pkg.workspaces.packages; }
  }
  if (fs.existsSync(path.join(root, 'pnpm-workspace.yaml'))) isMonorepo = true;

  if (fs.existsSync(path.join(root, 'pyproject.toml')) || fs.existsSync(path.join(root, 'requirements.txt'))) {
    ecosystems.push('python');
    if (!commands.test) commands.test = 'pytest';
    if (!commands.lint) commands.lint = 'ruff check .';
  }
  if (fs.existsSync(path.join(root, 'go.mod'))) {
    ecosystems.push('go');
    if (!commands.test) commands.test = 'go test ./...';
    if (!commands.build) commands.build = 'go build ./...';
  }
  if (fs.existsSync(path.join(root, 'Cargo.toml'))) {
    ecosystems.push('rust');
    if (!commands.test) commands.test = 'cargo test';
    if (!commands.build) commands.build = 'cargo build';
  }
  if (fs.existsSync(path.join(root, 'pom.xml'))) {
    ecosystems.push('java-maven');
    if (!commands.test) commands.test = 'mvn test';
  }
  if (fs.existsSync(path.join(root, 'build.gradle')) || fs.existsSync(path.join(root, 'build.gradle.kts'))) {
    ecosystems.push('java-gradle');
    if (!commands.test) commands.test = './gradlew test';
  }
  if (fs.existsSync(path.join(root, 'composer.json'))) {
    ecosystems.push('php');
    if (!commands.test) commands.test = 'composer test';
  }
  if (fs.existsSync(path.join(root, 'Gemfile'))) {
    ecosystems.push('ruby');
    if (!commands.test) commands.test = 'bundle exec rspec';
  }

  return { ecosystems: ecosystems.length ? ecosystems : ['generic'], commands, isMonorepo, workspaces };
}

function detectHosts(root, homeDir) {
  const hosts = [];
  const checks = [
    ['opencode', [path.join(root, 'opencode.json'), path.join(root, 'opencode.jsonc'), path.join(root, '.opencode'), path.join(homeDir, '.config', 'opencode')]],
    ['kilo', [path.join(root, 'kilo.json'), path.join(root, 'kilo.jsonc'), path.join(root, '.kilo'), path.join(homeDir, '.config', 'kilo')]],
    ['claude', [path.join(root, '.mcp.json'), path.join(root, '.claude'), path.join(homeDir, '.claude')]],
    ['cursor', [path.join(root, '.cursor'), path.join(root, '.cursorrules')]],
    ['windsurf', [path.join(root, '.windsurf'), path.join(root, '.windsurfrules')]],
    ['gemini', [path.join(root, '.gemini'), path.join(homeDir, '.gemini')]],
    ['pi', [path.join(homeDir, '.pi')]],
    ['hermes', [path.join(homeDir, '.hermes')]],
  ];
  for (const [id, paths] of checks) {
    if (paths.some((p) => fs.existsSync(p))) hosts.push(id);
  }
  return hosts;
}

/**
 * Construye el perfil adaptativo universal de cualquier proyecto (micro a monorepo, con o sin Git).
 */
export function buildProjectProfile(projectDir = process.cwd(), options = {}) {
  const root = path.resolve(projectDir || process.cwd());
  const homeDir = resolveHome(options);
  const pm = detectPackageManager(root);
  const eco = detectEcosystemsAndCommands(root, pm);
  const hasGit = fs.existsSync(path.join(root, '.git'));

  let specialists = [];
  try {
    const det = detectSpecialistNeeds(root);
    specialists = det.needs.map((n) => n.id);
  } catch {}

  let intro = null;
  try {
    intro = introspectProject(root, { persist: false, budgetMs: 300 });
  } catch {}

  const totalFiles = intro ? intro.totalFiles : 0;
  const sizeTier = intro ? intro.scale : (totalFiles < 12 ? 'micro' : totalFiles < 80 ? 'small' : totalFiles < 400 ? 'medium' : 'large');
  const lean = resolveEffectiveLeanMode(root, { specialists });
  const hosts = detectHosts(root, homeDir);
  let mapPreview = '';
  try {
    mapPreview = buildCodebaseMap(root, { budget: 600 });
  } catch {}

  const profile = {
    schemaVersion: '3.0.0',
    project: path.basename(root),
    generatedAt: new Date().toISOString(),
    hasGit,
    packageManager: pm,
    ecosystems: eco.ecosystems,
    isMonorepo: eco.isMonorepo || sizeTier === 'monorepo',
    workspaces: eco.workspaces.length ? eco.workspaces : (intro ? intro.workspaces : []),
    commands: eco.commands,
    sizeTier,
    totalFiles,
    specialists,
    leanMode: lean.configured,
    effectiveLeanMode: lean.effective,
    detectedHosts: hosts,
    hasCodebaseMap: Boolean(mapPreview),
    entryPoints: intro ? intro.entryPoints : [],
    hotspots: intro ? intro.hotspots.slice(0, 5).map((h) => h.file) : [],
    surfacesSummary: intro
      ? {
          routes: intro.surfaces.routes.length,
          cliCommands: intro.surfaces.cliCommands.length,
          schemas: intro.surfaces.schemas.length,
          trustBoundaries: intro.surfaces.trustBoundaries.length,
        }
      : { routes: 0, cliCommands: 0, schemas: 0, trustBoundaries: 0 },
  };

  if (options.persist !== false && !isHomeDir(root, options)) {
    const file = path.join(root, 'contextbase', 'profile.json');
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      writeAtomic(file, JSON.stringify(profile, null, 2) + '\n');
    } catch {}
  }

  return profile;
}

/**
 * Enruta cualquier problema/objetivo humano hacia el plan mínimo y completo,
 * incluyendo introspección REA y deducción automática de Happy + Unhappy Paths.
 */
export function routeProblem(projectDir = process.cwd(), goal = '', options = {}) {
  const root = path.resolve(projectDir || process.cwd());
  const text = String(goal || '').trim();
  const introspection = introspectProject(root, { goal: text, persist: false });
  const scenarios = deduceScenarios(root, { goal: text, introspection, persist: Boolean(options.persist) });
  const profile = buildProjectProfile(root, { ...options, persist: false });
  const cls = classifyComplexity(root, text);
  const lean = resolveEffectiveLeanMode(root, { taskText: text, specialists: profile.specialists });

  let memoryHits = [];
  try {
    if (text) {
      memoryHits = memorySearch(root, { query: text, limit: 4 }, options).results.map((r) => ({
        id: r.id,
        type: r.type,
        title: r.title,
        lifecycle: r.lifecycle,
      }));
    }
  } catch {}

  const useTelarana = cls.complexity === 'parallel' || (cls.complexity === 'complex' && profile.totalFiles >= 30);
  const verificationGates = ['tests', 'scenarios', 'slop', 'egm'];
  if (cls.complexity !== 'trivial') verificationGates.push('review', 'audit');

  const nextCommand = useTelarana
    ? `contextbase web start --prey "${text.replace(/"/g, '\\"')}" --spiders ${cls.suggestedSpiders}`
    : cls.complexity === 'trivial'
      ? `contextbase lean ${lean.effective}`
      : `contextbase sdd new <slug> --goal "${text.replace(/"/g, '\\"')}"`;

  return {
    goal: text || scenarios.goal,
    profile: {
      project: profile.project,
      ecosystems: profile.ecosystems,
      packageManager: profile.packageManager,
      sizeTier: profile.sizeTier,
      commands: profile.commands,
    },
    complexity: cls.complexity,
    rationale: cls.rationale,
    leanMode: lean.effective,
    sddPhases: cls.phases,
    specialists: profile.specialists,
    useTelarana,
    suggestedSpiders: cls.suggestedSpiders,
    memoryHits,
    introspection: {
      scale: introspection.scale,
      entryPoints: introspection.entryPoints,
      hotspots: introspection.hotspots.slice(0, 5),
      boundaries: {
        scopeMode: introspection.boundaries.scopeMode,
        examinedCount: introspection.boundaries.examinedCount,
        notExaminedCount: introspection.boundaries.notExaminedCount,
      },
    },
    scenarios: {
      goal: scenarios.goal,
      surfaces: scenarios.surfaces,
      autoDecisions: scenarios.autoDecisions,
      impactedCallers: scenarios.impactedCallers,
      happyPaths: scenarios.happyPaths,
      unhappyPaths: scenarios.unhappyPaths,
    },
    verificationGates,
    nextCommand,
  };
}

function stripMarkedBlock(content, startMarker, endMarker) {
  let out = content;
  let removed = 0;
  while (true) {
    const start = out.indexOf(startMarker);
    if (start === -1) break;
    const end = out.indexOf(endMarker, start + startMarker.length);
    if (end === -1) break;
    out = out.slice(0, start) + out.slice(end + endMarker.length);
    removed += 1;
  }
  return { content: out, removed };
}

function countOccurrences(text, needle) {
  let count = 0;
  let pos = 0;
  while (true) {
    const idx = text.indexOf(needle, pos);
    if (idx === -1) break;
    count += 1;
    pos = idx + needle.length;
  }
  return count;
}

function deduplicateContextBaseBlocks(raw) {
  const startTag = '<!-- CONTEXTBASE:START -->';
  const endTag = '<!-- CONTEXTBASE:END -->';
  const count = countOccurrences(raw, startTag);
  if (count <= 1) return { content: raw, deduplicated: 0 };
  const stripped = stripMarkedBlock(raw, startTag, endTag);
  const clean = `${stripped.content.trimEnd()}\n\n${CONTEXTBASE_RULE_BLOCK}\n`.replace(/\n{3,}/g, '\n\n').trim() + '\n';
  return { content: clean, deduplicated: Math.max(0, count - 1) };
}

function planAgentsMdMigration(filePath) {
  if (!fs.existsSync(filePath)) return null;
  const raw = fs.readFileSync(filePath, 'utf8');
  const blocksToRemove = [];
  const pairs = [
    ['gentle-ai:persona', '<!-- gentle-ai:persona -->', '<!-- /gentle-ai:persona -->'],
    ['gentle-ai:engram-protocol', '<!-- gentle-ai:engram-protocol -->', '<!-- /gentle-ai:engram-protocol -->'],
    ['contextbase-legacy', '<!-- contextbase:start -->', '<!-- /contextbase -->'],
    ['antislop-broken', '<!-- antislop:start -->', '<!-- antislop:end -->'],
  ];
  for (const [id, s, e] of pairs) {
    if (raw.includes(s) && raw.includes(e)) blocksToRemove.push({ id, start: s, end: e });
  }
  const hasDuplicateCb = countOccurrences(raw, '<!-- CONTEXTBASE:START -->') > 1;
  const hasCurrent = raw.includes(`<!-- CONTEXTBASE:v${CONTEXTBASE_VERSION} -->`) && !hasDuplicateCb;
  if (!blocksToRemove.length && hasCurrent) return null;
  return { file: filePath, blocksToRemove, hasDuplicateCb, updateContextbaseBlock: !hasCurrent };
}

function applyAgentsMdMigration(planItem) {
  const raw = fs.readFileSync(planItem.file, 'utf8');
  backupConfig(planItem.file);
  let next = raw;
  for (const b of planItem.blocksToRemove) {
    next = stripMarkedBlock(next, b.start, b.end).content;
  }
  // Elimina cualquier bloque previo (incluso duplicados) y escribe un único bloque v3.0.0.
  next = stripMarkedBlock(next, '<!-- CONTEXTBASE:START -->', '<!-- CONTEXTBASE:END -->').content;
  next = `${next.trimEnd()}\n\n${CONTEXTBASE_RULE_BLOCK}\n`.replace(/\n{3,}/g, '\n\n').trim() + '\n';
  writeAtomic(planItem.file, next);
  return { file: planItem.file, removedBlocks: planItem.blocksToRemove.map((b) => b.id), deduplicated: Boolean(planItem.hasDuplicateCb) };
}

/**
 * Planifica (solo lectura) la migración hacia ContextBase puro v3.0.0 sin orquestadores:
 * elimina `gentle-orchestrator`, `cb-orchestrator`, `sdd-*`, `jd-*`, `review-*`, `beads-*`,
 * MCPs legacy (`engram`, `beads`, `opencode-beads`), plugins `ponytail`/`beads` y restaura
 * `default_agent` al agente nativo `"build"`.
 */
export function planMigration(options = {}) {
  const homeDir = resolveHome(options);
  const keepSet = new Set(Array.isArray(options.keepAgents) ? options.keepAgents : []);
  const ocDir = path.join(homeDir, '.config', 'opencode');
  const ocTarget = pickOpenCodeConfigPath(ocDir);

  const plan = {
    homeDir,
    opencodeConfig: ocTarget.file,
    configExists: fs.existsSync(ocTarget.file),
    agentsToRemove: [],
    mcpToRemove: [],
    pluginsToRemove: [],
    defaultAgentChange: null,
    installOrchestrator: null,
    addContextbasePermission: false,
    ponytailStateFile: null,
    markdownPlans: [],
    preservedMcp: [],
    preservedAgents: [],
    totalActions: 0,
  };

  if (plan.configExists) {
    const parsed = ocTarget.format === 'jsonc' ? readJsonc(ocTarget.file) : readJsonSafe(ocTarget.file);
    if (parsed && typeof parsed === 'object') {
      const agents = parsed.agents && typeof parsed.agents === 'object' ? parsed.agents : {};
      for (const name of Object.keys(agents)) {
        if (LEGACY_AGENT_RE.test(name) && !keepSet.has(name)) plan.agentsToRemove.push(name);
        else plan.preservedAgents.push(name);
      }

      const servers = parsed.mcp && parsed.mcp.servers && typeof parsed.mcp.servers === 'object' ? parsed.mcp.servers : {};
      for (const name of Object.keys(servers)) {
        if (LEGACY_MCP_NAMES.has(name.toLowerCase())) plan.mcpToRemove.push(name);
        else plan.preservedMcp.push(name);
      }

      const plugins = Array.isArray(parsed.plugins) ? parsed.plugins : [];
      for (const p of plugins) {
        if (typeof p === 'string' && LEGACY_PLUGIN_RE.test(p)) plan.pluginsToRemove.push(p);
      }

      if (typeof parsed.default_agent === 'string' && LEGACY_AGENT_RE.test(parsed.default_agent) && !keepSet.has(parsed.default_agent)) {
        plan.defaultAgentChange = { from: parsed.default_agent, to: 'build' };
      }

      const perms = Array.isArray(parsed.permissions) ? parsed.permissions : [];
      if (Array.isArray(parsed.permissions) && !perms.some((p) => p && p.action === 'contextbase_*')) {
        plan.addContextbasePermission = true;
      }
    }
  }

  const ponytailFlag = path.join(ocDir, '.ponytail-active');
  if (fs.existsSync(ponytailFlag)) plan.ponytailStateFile = ponytailFlag;

  for (const md of [
    path.join(ocDir, 'AGENTS.md'),
    path.join(homeDir, '.claude', 'CLAUDE.md'),
    path.join(homeDir, '.gemini', 'GEMINI.md'),
  ]) {
    const item = planAgentsMdMigration(md);
    if (item) plan.markdownPlans.push(item);
  }

  plan.totalActions =
    plan.agentsToRemove.length +
    plan.mcpToRemove.length +
    plan.pluginsToRemove.length +
    (plan.defaultAgentChange ? 1 : 0) +
    (plan.addContextbasePermission ? 1 : 0) +
    (plan.ponytailStateFile ? 1 : 0) +
    plan.markdownPlans.length;

  return plan;
}

/**
 * Aplica la migración segura con respaldos versionados. Sin `apply: true`, solo devuelve el plan.
 */
export function applyMigration(options = {}) {
  const plan = planMigration(options);
  if (!options.apply) {
    return { applied: false, dryRun: true, plan, backups: [], changes: [] };
  }

  const backups = [];
  const changes = [];
  const ocTarget = pickOpenCodeConfigPath(path.join(plan.homeDir, '.config', 'opencode'));

  if (plan.configExists && (plan.agentsToRemove.length || plan.mcpToRemove.length || plan.pluginsToRemove.length || plan.defaultAgentChange || plan.addContextbasePermission)) {
    const raw = fs.readFileSync(ocTarget.file, 'utf8');
    const parsed = ocTarget.format === 'jsonc' ? readJsonc(ocTarget.file) : readJsonSafe(ocTarget.file);
    if (!parsed || typeof parsed !== 'object') {
      throw new Error(`No se pudo parsear ${ocTarget.file}; migracion cancelada sin tocar el archivo.`);
    }
    const bak = backupConfig(ocTarget.file);
    if (typeof bak === 'string') backups.push(bak);

    const nextAgents = { ...(parsed.agents && typeof parsed.agents === 'object' ? parsed.agents : {}) };
    for (const name of plan.agentsToRemove) delete nextAgents[name];

    const nextMcp = parsed.mcp && typeof parsed.mcp === 'object' ? JSON.parse(JSON.stringify(parsed.mcp)) : {};
    if (nextMcp.servers && typeof nextMcp.servers === 'object') {
      for (const name of plan.mcpToRemove) delete nextMcp.servers[name];
    }

    const nextPlugins = (Array.isArray(parsed.plugins) ? parsed.plugins : []).filter(
      (p) => !(typeof p === 'string' && LEGACY_PLUGIN_RE.test(p))
    );

    if (ocTarget.format === 'jsonc') {
      let out = raw;
      if (plan.agentsToRemove.length) out = setJsoncPath(out, ['agents'], nextAgents);
      if (plan.mcpToRemove.length) out = setJsoncPath(out, ['mcp'], nextMcp);
      if (plan.pluginsToRemove.length) out = setJsoncPath(out, ['plugins'], nextPlugins);
      if (plan.defaultAgentChange) out = setJsoncPath(out, ['default_agent'], plan.defaultAgentChange.to);
      if (plan.addContextbasePermission) {
        const perms = Array.isArray(parsed.permissions) ? parsed.permissions : [];
        out = setJsoncPath(out, ['permissions'], [...perms, { action: 'contextbase_*', resource: '*', effect: 'allow' }]);
      }
      writeAtomic(ocTarget.file, out);
    } else {
      const next = { ...parsed };
      if (plan.agentsToRemove.length) next.agents = nextAgents;
      if (plan.mcpToRemove.length) next.mcp = nextMcp;
      if (plan.pluginsToRemove.length) next.plugins = nextPlugins;
      if (plan.defaultAgentChange) next.default_agent = plan.defaultAgentChange.to;
      if (plan.addContextbasePermission) {
        const perms = Array.isArray(parsed.permissions) ? parsed.permissions : [];
        next.permissions = [...perms, { action: 'contextbase_*', resource: '*', effect: 'allow' }];
      }
      writeAtomic(ocTarget.file, JSON.stringify(next, null, 2) + '\n');
    }

    changes.push({
      file: ocTarget.file,
      agentsRemoved: plan.agentsToRemove,
      mcpRemoved: plan.mcpToRemove,
      pluginsRemoved: plan.pluginsToRemove,
      defaultAgentChange: plan.defaultAgentChange,
    });
  }

  for (const item of plan.markdownPlans) {
    changes.push(applyAgentsMdMigration(item));
  }

  if (plan.ponytailStateFile && fs.existsSync(plan.ponytailStateFile)) {
    const bak = backupConfig(plan.ponytailStateFile);
    if (typeof bak === 'string') backups.push(bak);
    fs.unlinkSync(plan.ponytailStateFile);
    changes.push({ file: plan.ponytailStateFile, removed: true });
  }

  return { applied: true, dryRun: false, plan, backups, changes };
}

/**
 * Limpia redundancias propias de ContextBase dentro de un proyecto:
 * - `.opencode/rules/contextbase.md` cuando existe `AGENTS.md`
 * - skills obsoletas (`contextbase-lean`, `contextbase-sdd`) en carpetas de workspace
 * - plugin local `.opencode/plugins/contextbase-auto.js` si ya existe global válido
 * - bloques `<!-- CONTEXTBASE:START -->` duplicados en `AGENTS.md` / `CLAUDE.md`
 */
export function cleanProjectRedundancy(projectDir = process.cwd(), options = {}) {
  const root = path.resolve(projectDir || process.cwd());
  const dryRun = Boolean(options.dryRun);
  const homeDir = resolveHome(options);
  const removed = [];
  const deduplicated = [];
  const kept = [];

  if (isHomeDir(root, options)) {
    return { ok: true, skipped: 'home-directory', dryRun, removed, deduplicated, kept };
  }

  const removePath = (absPath, reason) => {
    const rel = path.relative(root, absPath).replace(/\\/g, '/');
    if (!fs.existsSync(absPath)) return;
    removed.push({ path: rel, reason });
    if (!dryRun) {
      try {
        fs.rmSync(absPath, { recursive: true, force: true });
      } catch {}
    }
  };

  // 1. Regla duplicada de OpenCode
  if (fs.existsSync(path.join(root, 'AGENTS.md'))) {
    const dupRule = path.join(root, '.opencode', 'rules', 'contextbase.md');
    removePath(dupRule, 'duplicado de AGENTS.md');
    if (!dryRun) {
      const rulesDir = path.dirname(dupRule);
      try {
        if (fs.existsSync(rulesDir) && fs.readdirSync(rulesDir).length === 0) fs.rmdirSync(rulesDir);
      } catch {}
    }
  }

  // 2. Skills obsoletas consolidadas en workspace y copia local duplicada si existe global
  for (const base of ['.agents/skills', '.opencode/skills', '.kilo/skills']) {
    for (const obsolete of OBSOLETE_SKILLS) {
      removePath(path.join(root, ...base.split('/'), obsolete), 'skill consolidada en contextbase');
    }
  }
  const globalOcSkill = path.join(homeDir, '.config', 'opencode', 'skills', 'contextbase', 'SKILL.md');
  const localOcSkillDir = path.join(root, '.opencode', 'skills', 'contextbase');
  if (fs.existsSync(globalOcSkill) && fs.existsSync(localOcSkillDir)) {
    removePath(localOcSkillDir, 'skill global ya activa (evita copia local desactualizada en OpenCode)');
    if (!dryRun) {
      const skillsDir = path.dirname(localOcSkillDir);
      try {
        if (fs.existsSync(skillsDir) && fs.readdirSync(skillsDir).length === 0) fs.rmdirSync(skillsDir);
      } catch {}
    }
  }

  // 3. Plugin local duplicado si ya existe global válido
  const globalPlugin = path.join(homeDir, '.config', 'opencode', 'plugins', 'contextbase-auto.js');
  let hasValidGlobal = false;
  if (fs.existsSync(globalPlugin)) {
    try {
      hasValidGlobal = validateOpenCodePluginSource(fs.readFileSync(globalPlugin, 'utf8')).ok;
    } catch {}
  }
  const localPluginCandidates = [
    path.join(root, '.opencode', 'plugins', 'contextbase-auto.js'),
    path.join(root, '.opencode', 'plugin', 'contextbase-auto.js'),
  ];
  for (const lp of localPluginCandidates) {
    if (!fs.existsSync(lp)) continue;
    if (hasValidGlobal) removePath(lp, 'plugin global válido ya activo (evita Duplicate plugin ID)');
    else kept.push({ path: path.relative(root, lp).replace(/\\/g, '/'), reason: 'sin plugin global válido' });
  }

  // 4. Bloques CONTEXTBASE:START duplicados en archivos de reglas raíz
  for (const rel of ['AGENTS.md', 'CLAUDE.md']) {
    const abs = path.join(root, rel);
    if (!fs.existsSync(abs)) continue;
    try {
      const raw = fs.readFileSync(abs, 'utf8');
      const res = deduplicateContextBaseBlocks(raw);
      if (res.deduplicated > 0) {
        deduplicated.push({ path: rel, duplicatesRemoved: res.deduplicated });
        if (!dryRun) writeAtomic(abs, res.content);
      }
    } catch {}
  }

  return {
    ok: true,
    dryRun,
    totalCleaned: removed.length + deduplicated.length,
    removed,
    deduplicated,
    kept,
  };
}

const CAPABILITY_CATALOG = [
  { id: 'introspect', module: 'src/introspect.js', cli: 'contextbase introspect', mcp: 'contextbase_adapt (action="introspect")', tags: ['rea', 'escala', 'hotspots', 'callers', 'evidencia'], summary: 'Índice rápido, escala micro..monorepo, fronteras examined/notExamined y llamadores.' },
  { id: 'scenarios', module: 'src/scenarios.js', cli: 'contextbase scenarios [--verify]', mcp: 'contextbase_adapt (action="scenarios|verify")', tags: ['happy', 'unhappy', 'pruebas', 'riesgos'], summary: 'Deducción automática de decisiones, Happy+Unhappy Path y auditoría de cobertura.' },
  { id: 'blueprint', module: 'src/blueprint.js', cli: 'contextbase blueprint <plan|status|gate|advance|contracts|list>', mcp: 'contextbase_adapt (action="blueprint")', tags: ['obra', 'fases', 'duenos', 'contratos', 'rattle', 'blood', 'rust-anything'], summary: 'Dueño(s), Directores, Cuadrilla dinámica, fases estrictas bloqueadas y equivalencia conductual.' },
  { id: 'pipeline', module: 'src/adapt.js', cli: 'contextbase adapt pipeline --goal "<objetivo>"', mcp: 'contextbase_adapt (action="pipeline")', tags: ['code-mode', 'utcp', 'autonomo', 'todo-en-uno'], summary: 'Orquestación atómica en 1 paso: introspección + escenarios + blueprint + Lean + memoria + cobertura.' },
  { id: 'memory', module: 'src/memory.js', cli: 'contextbase memory <save|search|context|review>', mcp: 'contextbase_memory', tags: ['memoria', 'bm25', 'engram', 'persistencia'], summary: 'Memoria estructurada cross-session con BM25, topic_key upsert y detección needs_review.' },
  { id: 'lean', module: 'src/lean.js', cli: 'contextbase lean [auto|lite|full|ultra|off|map|audit]', mcp: 'contextbase_lean', tags: ['ponytail', 'minimalismo', 'deuda', 'mapa'], summary: 'Disciplina Lean de 7 escalones, mapa de reutilización y libro de deuda shortcut.' },
  { id: 'sdd', module: 'src/sdd.js', cli: 'contextbase sdd <classify|new|phase|advance|verify|archive>', mcp: 'contextbase_sdd', tags: ['spec', 'diseno', 'cambios'], summary: 'Flujo SDD adaptativo sin burocracia innecesaria.' },
  { id: 'egm', module: 'src/egm.js', cli: 'contextbase egm <unified|review|drift>', mcp: 'contextbase_egm_review', tags: ['calidad', 'deriva', 'docs', 'goldfish'], summary: 'Verificación adversarial unificada sobre docs, deriva, Lean, slop y Happy+Unhappy.' },
  { id: 'telarana', module: 'src/web.js', cli: 'contextbase web <start|arbitrate|flow|metrics|weave>', mcp: 'contextbase_swarm_*', tags: ['paralelo', 'worktree', 'arbitro', 'spiders'], summary: 'Red paralela de worktrees con hilos disjuntos y Árbitro Automático.' },
  { id: 'specialists', module: 'src/specialists.js', cli: 'contextbase specialists <status|plan|provision|release>', mcp: 'contextbase_specialists', tags: ['cuadrilla', 'agentes', 'temporal'], summary: 'Provisiona especialistas temporales por evidencia y los retira al cerrar.' },
  { id: 'clean', module: 'src/adapt.js', cli: 'contextbase adapt clean | contextbase migrate', mcp: 'contextbase_adapt (action="clean|migrate")', tags: ['limpieza', 'migracion', 'redundancia'], summary: 'Elimina reglas/skills/plugins duplicados y orquestadores legacy.' },
];

/**
 * Descubrimiento progresivo de capacidades (estilo UTCP/code-mode): devuelve solo
 * las entradas relevantes para mantener el contexto mínimo.
 */
export function discoverCapabilities(query = '') {
  const q = String(query || '').trim().toLowerCase();
  const list = !q
    ? CAPABILITY_CATALOG
    : CAPABILITY_CATALOG.filter((item) => {
        const hay = `${item.id} ${item.summary} ${item.tags.join(' ')} ${item.cli}`.toLowerCase();
        return q.split(/\s+/).every((tok) => hay.includes(tok));
      });
  return { query: q, total: list.length, capabilities: list };
}

/**
 * Pipeline autónomo atómico (estilo code-mode): en una sola llamada ejecuta
 * introspección REA -> escenarios Happy+Unhappy -> blueprint de fases estrictas ->
 * mapa Lean -> memoria relevante -> auditoría de cobertura actual.
 */
export function runAutonomousPipeline(projectDir = process.cwd(), options = {}) {
  const root = path.resolve(projectDir || process.cwd());
  const goalInput = String(options.goal || '').trim();
  const persist = options.persist !== false && !isHomeDir(root, options);

  const introspection = introspectProject(root, {
    goal: goalInput,
    files: options.files || null,
    persist,
    budgetMs: 400,
  });

  const scenarios = deduceScenarios(root, {
    goal: goalInput,
    files: options.files || null,
    introspection,
    persist,
  });

  const effectiveGoal = goalInput || scenarios.goal;
  let blueprint = getActiveBlueprint(root, options.id || null);
  let blueprintCreated = false;
  if ((!blueprint || options.force) && !isHomeDir(root, options) && effectiveGoal) {
    try {
      blueprint = createBlueprint(root, {
        id: options.id || undefined,
        goal: effectiveGoal,
        files: options.files || null,
        introspection,
        force: Boolean(options.force),
        provisionCrew: Boolean(options.provisionCrew),
      });
      blueprintCreated = true;
    } catch {}
  }

  const coverage = verifyScenarioCoverage(root, {
    files: options.files || null,
    base: options.base || undefined,
    goal: effectiveGoal,
    introspection,
  });

  const lean = resolveEffectiveLeanMode(root, { taskText: effectiveGoal });
  let mapPreview = '';
  try {
    mapPreview = buildCodebaseMap(root, { budget: 700 });
  } catch {}

  let memoryHits = [];
  try {
    memoryHits = memorySearch(root, { query: effectiveGoal, limit: 3 }, options).results.map((r) => ({
      id: r.id,
      type: r.type,
      title: r.title,
      lifecycle: r.lifecycle,
    }));
  } catch {}

  const activePhase = blueprint && Array.isArray(blueprint.phases)
    ? (blueprint.phases.find((p) => p.status === 'active') || null)
    : null;

  return {
    goal: effectiveGoal,
    scale: introspection.scale,
    leanMode: lean.effective,
    introspection: {
      scale: introspection.scale,
      totalFiles: introspection.totalFiles,
      entryPoints: introspection.entryPoints,
      hotspots: introspection.hotspots.slice(0, 5),
      boundaries: {
        scopeMode: introspection.boundaries.scopeMode,
        examinedCount: introspection.boundaries.examinedCount,
        notExaminedCount: introspection.boundaries.notExaminedCount,
      },
    },
    scenarios: {
      surfaces: scenarios.surfaces,
      autoDecisions: scenarios.autoDecisions,
      impactedCallers: scenarios.impactedCallers,
      happyPaths: scenarios.happyPaths,
      unhappyPaths: scenarios.unhappyPaths,
    },
    coverage: {
      verdict: coverage.verdict,
      readinessScore: coverage.readinessScore,
      risks: coverage.risks,
      summary: coverage.summary,
    },
    blueprint: blueprint
      ? {
          id: blueprint.id,
          created: blueprintCreated,
          domain: blueprint.domain,
          status: blueprint.status,
          topology: blueprint.organization.topology,
          ownersCount: blueprint.organization.owners.length,
          crewCount: blueprint.organization.crew.length,
          currentPhase: activePhase ? {
            order: activePhase.order + 1,
            total: blueprint.phases.length,
            id: activePhase.id,
            title: activePhase.title,
            effects: activePhase.effects,
            leadRole: activePhase.leadRole,
            forbiddenActions: activePhase.forbiddenActions,
            ensures: activePhase.ensures,
          } : null,
        }
      : null,
    memoryHits,
    mapPreview,
    nextAction: activePhase
      ? `Ejecutar únicamente la fase "${activePhase.id}" (${activePhase.effects}) sin tocar fases posteriores; al terminar correr: contextbase blueprint advance --id ${blueprint.id}`
      : `Verificar cierre con contextbase egm unified`,
  };
}

/**
 * Enrutador autónomo único para `/contextbase [texto libre]` y `contextbase do [texto]`.
 * Analiza la intención natural + el estado real del proyecto y ejecuta automáticamente
 * lo que corresponda sin obligar al usuario a recordar subcomandos.
 */
export function dispatchAutonomousCommand(projectDir = process.cwd(), inputText = '', options = {}) {
  const root = path.resolve(projectDir || process.cwd());
  const raw = String(inputText || '').trim().replace(/^\/contextbase\s*/i, '').trim();
  const low = raw.toLowerCase();

  const buildDirective = (title, lines, nextAction) => {
    const out = [
      `# ContextBase Autónomo :: ${title}`,
      ...lines.filter(Boolean),
      `Siguiente acción: ${nextAction}`,
    ].join('\n');
    return out.length > 1600 ? `${out.slice(0, 1597)}...` : out;
  };

  // 1. Cambio de modo Lean
  if (/^(\/cb-lean\b|modo\s+(lean|lite|full|ultra|auto|normal|off)|lean\s+(auto|lite|full|ultra|off)|desactivar\s+lean|stop\s+lean|activar\s+lean)/i.test(low)) {
    const modeMatch = low.match(/\b(auto|lite|full|ultra|off|normal)\b/);
    const requested = modeMatch ? (modeMatch[1] === 'normal' ? 'off' : modeMatch[1]) : 'auto';
    const targetMode = normalizeLeanMode(requested) || 'auto';
    const saved = setLeanMode(root, targetMode, { global: /\bglobal|default\b/.test(low) });
    const summary = `Modo Lean actualizado a "${saved.mode}" (${saved.scope}).`;
    const nextAction = `Continuar aplicando disciplina Lean (${saved.mode}) sin recortar seguridad ni manejo de errores.`;
    return {
      intent: 'lean-mode',
      input: raw,
      summary,
      data: saved,
      nextAction,
      agentDirective: buildDirective('Modo Lean', [`- ${summary}`], nextAction),
    };
  }

  // 2. Avance o compuerta de fase en obra activa
  if (/\b(avanzar\s+fase|siguiente\s+fase|cerrar\s+fase|aprobar\s+compuerta|pasar\s+a\s+fase|compuerta)\b/i.test(low)) {
    const bp = getActiveBlueprint(root);
    if (!bp) {
      const pipe = runAutonomousPipeline(root, { goal: raw, ...options });
      const nextAction = pipe.nextAction;
      return {
        intent: 'blueprint-advance',
        input: raw,
        summary: 'No había obra activa; se creó el plano maestro automáticamente.',
        data: pipe,
        nextAction,
        agentDirective: buildDirective('Nueva Obra Creada', [
          `- Obra: ${pipe.blueprint ? pipe.blueprint.id : 'sin obra'} | Escala: ${pipe.scale}`,
          pipe.blueprint && pipe.blueprint.currentPhase ? `- Fase activa: ${pipe.blueprint.currentPhase.id} (${pipe.blueprint.currentPhase.effects})` : '',
        ], nextAction),
      };
    }
    const activePhase = bp.phases.find((p) => p.status === 'active') || null;
    const gate = gatePhase(root, bp.id, activePhase ? activePhase.id : null, {
      evidence: options.evidence,
      artifacts: options.artifacts,
      autoEvidence: Boolean(options.autoEvidence),
    });
    let result = { blueprintId: bp.id, gate, advanced: false, currentPhase: activePhase ? activePhase.id : null };
    if (gate.passed && options.advance !== false) {
      result = advanceBlueprintPhase(root, bp.id, {
        evidence: options.evidence,
        artifacts: options.artifacts,
        autoEvidence: Boolean(options.autoEvidence),
      });
    }
    const summary = result.advanced
      ? `Fase "${result.previousPhase}" aprobada; fase activa ahora: "${result.currentPhase || 'completada'}".`
      : `Compuerta de "${gate.phaseId}" bloqueada: ${gate.blockers.join('; ') || 'falta evidencia'}.`;
    const nextAction = result.advanced
      ? (result.currentPhase ? `Ejecutar exclusivamente la fase "${result.currentPhase}" sin mezclar fases futuras.` : 'Obra finalizada y registrada en memoria.')
      : `Resolver bloqueos de "${gate.phaseId}" (${gate.blockers.join('; ')}) antes de avanzar.`;
    return {
      intent: 'blueprint-advance',
      input: raw,
      summary,
      data: result,
      nextAction,
      agentDirective: buildDirective('Compuerta de Fase', [`- Obra: ${bp.id}`, `- ${summary}`], nextAction),
    };
  }

  // 3. Verificación integral de calidad, EGM, slop, cobertura y deuda
  if (/\b(verificar|verifica|revisar|revisa|auditar|audita|calidad|egm|slop|deriva|deuda|cobertura|pruebas|seguridad)\b/i.test(low)) {
    const egm = egmUnifiedVerify(root, { persist: false, base: options.base });
    const cov = verifyScenarioCoverage(root, { base: options.base, files: options.files });
    const debt = scanDebt(root);
    const guard = (() => { try { return guardCheck(root); } catch { return { status: 'unknown', drifts: [] }; } })();
    const summary = `Veredicto EGM unificado: ${egm.verdict} | Cobertura Happy+Unhappy: ${cov.verdict} (${cov.readinessScore}/100) | Deuda shortcut: ${debt.total} (${debt.noTrigger} sin trigger) | Guardia: ${guard.status}.`;
    const issues = [
      ...(egm.reasons || []),
      ...(cov.missingCoverage || []).slice(0, 3),
    ];
    const nextAction = egm.verdict === 'PASS' && cov.verdict === 'READY'
      ? 'Calidad verificada en PASS; listo para registrar en changelog/memoria y cerrar.'
      : `Corregir antes de cerrar: ${issues.slice(0, 3).join(' | ') || 'revisar hallazgos'}.`;
    return {
      intent: 'verify-quality',
      input: raw,
      summary,
      data: { egm, coverage: cov, debt: { total: debt.total, noTrigger: debt.noTrigger }, guard },
      nextAction,
      agentDirective: buildDirective('Verificación Integral', [
        `- ${summary}`,
        ...issues.slice(0, 4).map((i) => `- Hallazgo: ${i}`),
      ], nextAction),
    };
  }

  // 4. Mantenimiento, diagnóstico, limpieza de redundancias y migración segura (dry-run)
  if (/\b(limpiar|limpia|redundancia|duplicado|migrar|migra|diagnosticar|diagnostico|doctor|reparar)\b/i.test(low)) {
    const wantMigrate = /\bmigra/i.test(low);
    const clean = cleanProjectRedundancy(root, { dryRun: Boolean(options.dryRun), homeDir: options.homeDir });
    const migration = wantMigrate ? planMigration({ homeDir: options.homeDir }) : null;
    const summary = wantMigrate
      ? `Limpieza local: ${clean.totalCleaned} ajuste(s). Migración global (dry-run): ${migration.totalActions} acción(es) detectada(s) sin tocar configuraciones del usuario.`
      : `Limpieza de redundancias completada: ${clean.totalCleaned} elemento(s) depurado(s).`;
    const nextAction = wantMigrate && migration && migration.totalActions > 0
      ? 'Revisar el plan de migración y confirmar con `contextbase migrate --apply` si deseas aplicarlo.'
      : 'Entorno depurado; ejecutar `contextbase doctor` si deseas comprobar la instalación global.';
    return {
      intent: 'maintenance',
      input: raw,
      summary,
      data: { clean, migration },
      nextAction,
      agentDirective: buildDirective('Mantenimiento y Limpieza', [`- ${summary}`], nextAction),
    };
  }

  // 5. Consulta de memoria estructurada
  if (/\b(recordar|recuerda|memoria|decisiones|que decidimos|buscar en memoria|historial)\b/i.test(low)) {
    const query = raw.replace(/\b(recordar|recuerda|memoria|buscar en memoria|que decidimos)\b/gi, '').trim();
    const res = query ? memorySearch(root, { query, limit: 5 }, options) : memoryContext(root, { limit: 5 });
    const hits = Array.isArray(res && res.results) ? res.results : ((res && res.recentDecisions) || []);
    const summary = query
      ? `Memoria ("${query}"): ${hits.length} resultado(s) relevantes.`
      : `Memoria del proyecto: ${(res && res.active) || hits.length} recuerdo(s) activos.`;
    const nextAction = hits.length
      ? 'Usar las decisiones recuperadas como restricción vigente antes de editar.'
      : 'Sin recuerdos previos sobre este tema; registrar nuevas decisiones duraderas con contextbase_memory.';
    return {
      intent: 'memory',
      input: raw,
      summary,
      data: res,
      nextAction,
      agentDirective: buildDirective('Memoria Estructurada', [
        `- ${summary}`,
        ...hits.slice(0, 4).map((h) => `- [${h.type || 'info'}] ${h.title}`),
      ], nextAction),
    };
  }

  // 6. Trabajo paralelo / Telaraña multi-dueños
  if (/\b(en paralelo|telarana|telaraña|swarm|varios modulos|multi-?modulo|multi-?agente|spiders)\b/i.test(low)) {
    const route = routeProblem(root, raw, options);
    const pipe = runAutonomousPipeline(root, { goal: raw, ...options });
    const summary = `Modo Telaraña deducido (${route.complexity}, ${route.suggestedSpiders} arañas sugeridas, ${pipe.blueprint ? pipe.blueprint.ownersCount : 1} dueño(s)).`;
    const nextAction = route.nextCommand;
    return {
      intent: 'parallel-web',
      input: raw,
      summary,
      data: { route, pipeline: pipe },
      nextAction,
      agentDirective: buildDirective('Telaraña Paralela Multi-Dueños', [
        `- ${summary}`,
        `- Escala: ${pipe.scale} | Happy: ${pipe.scenarios.happyPaths.length} | Unhappy: ${pipe.scenarios.unhappyPaths.length}`,
        pipe.blueprint && pipe.blueprint.currentPhase ? `- Fase inicial obligatoria: ${pipe.blueprint.currentPhase.id}` : '',
      ], nextAction),
    };
  }

  // 7. Defecto autónomo: construir, continuar o diagnosticar el estado completo en 1 paso
  const pipe = runAutonomousPipeline(root, { goal: raw, ...options });
  const phase = pipe.blueprint && pipe.blueprint.currentPhase;
  const summary = phase
    ? `Proyecto ${pipe.scale} | Obra "${pipe.blueprint.id}" en fase [${phase.order}/${phase.total}] "${phase.id}" (${phase.effects}) | Happy: ${pipe.scenarios.happyPaths.length}, Unhappy: ${pipe.scenarios.unhappyPaths.length} | Cobertura: ${pipe.coverage.verdict}.`
    : `Proyecto ${pipe.scale} | Lean: ${pipe.leanMode} | Happy: ${pipe.scenarios.happyPaths.length}, Unhappy: ${pipe.scenarios.unhappyPaths.length} | Cobertura: ${pipe.coverage.verdict}.`;

  const lines = [
    `- Objetivo: ${pipe.goal}`,
    `- ${summary}`,
    `- Evidencia REA (${pipe.introspection.boundaries.scopeMode}): ${pipe.introspection.boundaries.examinedCount} inspeccionado(s), ${pipe.introspection.boundaries.notExaminedCount} en notExamined.`,
    ...pipe.scenarios.happyPaths.slice(0, 2).map((h) => `- Happy [${h.id}]: ${h.title}`),
    ...pipe.scenarios.unhappyPaths.slice(0, 3).map((u) => `- Unhappy [${u.id}]: ${u.title}`),
  ];
  if (phase && phase.forbiddenActions && phase.forbiddenActions.length) {
    lines.push(`- Prohibido en esta fase: ${phase.forbiddenActions.join('; ')}`);
  }

  return {
    intent: 'build-or-continue',
    input: raw,
    summary,
    data: pipe,
    nextAction: pipe.nextAction,
    agentDirective: buildDirective('Ejecución Autónoma Adaptativa', lines, pipe.nextAction),
  };
}

export {
  createBlueprint,
  getActiveBlueprint,
  gatePhase,
  advanceBlueprintPhase,
  recordBehaviorBaseline,
  verifyBehaviorBaseline,
  listBlueprints,
};

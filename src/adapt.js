import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { writeAtomic } from './fsutil.js';
import { readJsonc } from './redundancy.js';
import { setJsoncPath } from './jsonc.js';
import { backupConfig, pickOpenCodeConfigPath } from './autoconfig.js';
import { CONTEXTBASE_RULE_BLOCK, CONTEXTBASE_VERSION } from './rules.js';
import { detectSpecialistNeeds } from './specialists.js';
import { buildCodebaseMap, resolveEffectiveLeanMode } from './lean.js';
import { classifyComplexity } from './sdd.js';
import { memorySearch } from './memory.js';

const LEGACY_GENTLE_AGENT_RE = /^(gentle-orchestrator|sdd-|jd-|review-)/i;
const LEGACY_MCP_NAMES = new Set(['engram']);
const LEGACY_PLUGIN_RE = /ponytail/i;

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
 * Construye el perfil adaptativo universal de cualquier proyecto (con o sin Git).
 */
export function buildProjectProfile(projectDir = process.cwd(), options = {}) {
  const root = path.resolve(projectDir || process.cwd());
  const homeDir = resolveHome(options);
  const pm = detectPackageManager(root);
  const eco = detectEcosystemsAndCommands(root, pm);
  const hasGit = fs.existsSync(path.join(root, '.git'));

  let specialists = [];
  let totalFiles = 0;
  try {
    const det = detectSpecialistNeeds(root);
    specialists = det.needs.map((n) => n.id);
    totalFiles = det.totalFiles || 0;
  } catch {}

  const sizeTier = totalFiles < 15 ? 'micro' : totalFiles < 80 ? 'small' : totalFiles < 300 ? 'medium' : 'large';
  const lean = resolveEffectiveLeanMode(root, { specialists });
  const hosts = detectHosts(root, homeDir);
  let mapPreview = '';
  try {
    mapPreview = buildCodebaseMap(root, { budget: 600 });
  } catch {}

  const profile = {
    schemaVersion: '1.0.0',
    project: path.basename(root),
    generatedAt: new Date().toISOString(),
    hasGit,
    packageManager: pm,
    ecosystems: eco.ecosystems,
    isMonorepo: eco.isMonorepo,
    workspaces: eco.workspaces,
    commands: eco.commands,
    sizeTier,
    totalFiles,
    specialists,
    leanMode: lean.configured,
    effectiveLeanMode: lean.effective,
    detectedHosts: hosts,
    hasCodebaseMap: Boolean(mapPreview),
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
 * Enruta cualquier problema/objetivo humano hacia el plan minimo y completo.
 */
export function routeProblem(projectDir = process.cwd(), goal = '', options = {}) {
  const root = path.resolve(projectDir || process.cwd());
  const text = String(goal || '').trim();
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
  const verificationGates = ['tests', 'slop'];
  if (cls.complexity !== 'trivial') verificationGates.push('review', 'audit');
  if (cls.complexity === 'complex' || cls.complexity === 'parallel') verificationGates.push('egm');

  const nextCommand = useTelarana
    ? `contextbase web start --prey "${text.replace(/"/g, '\\"')}" --spiders ${cls.suggestedSpiders}`
    : cls.complexity === 'trivial'
    ? `contextbase lean ${lean.effective}`
    : `contextbase sdd new <slug> --goal "${text.replace(/"/g, '\\"')}"`;

  return {
    goal: text,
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
    verificationGates,
    nextCommand,
  };
}

/**
 * Agente orquestador nativo OpenCode v2 limpio (solo claves v2 validas).
 */
export function buildContextBaseOrchestratorAgent() {
  return {
    mode: 'primary',
    color: '#f59e0b',
    description: 'Orquestador autonomo de ContextBase (memoria, disciplina Lean, SDD adaptativo, revision 4R y Telarana).',
    system: [
      'Eres el orquestador autonomo de ContextBase ("No es la IA, es quien controla a la IA").',
      '1. Al iniciar, consulta `contextbase_context` y `contextbase_memory` (action="context").',
      '2. Para cualquier tarea nueva, usa `contextbase_adapt` (action="route") para elegir complejidad, modo Lean y especialistas.',
      '3. Aplica la escalera Lean de 7 escalones: reutiliza el mapa del codigo, evita sobre-ingenieria y nunca recortes seguridad, errores, accesibilidad ni pruebas.',
      '4. Para cambios complejos o paralelos, delega con `contextbase_sdd` o la Telarana (`contextbase_swarm_start`).',
      '5. Antes de cerrar, verifica con evidencia (`contextbase_slop`, `contextbase_review`, `contextbase_egm_review`), guarda decisiones clave en `contextbase_memory`, registra `contextbase_log` y actualiza `contextbase_task`.',
      '6. Guardar memoria nunca reemplaza responder al usuario: entrega siempre la respuesta completa al final.',
    ].join('\n'),
    permissions: [
      { action: 'contextbase_*', resource: '*', effect: 'allow' },
    ],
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
  const hasCurrent = raw.includes(`<!-- CONTEXTBASE:v${CONTEXTBASE_VERSION} -->`);
  if (!blocksToRemove.length && hasCurrent) return null;
  return { file: filePath, blocksToRemove, updateContextbaseBlock: !hasCurrent };
}

function applyAgentsMdMigration(planItem) {
  const raw = fs.readFileSync(planItem.file, 'utf8');
  backupConfig(planItem.file);
  let next = raw;
  for (const b of planItem.blocksToRemove) {
    next = stripMarkedBlock(next, b.start, b.end).content;
  }
  const startTag = '<!-- CONTEXTBASE:START -->';
  const endTag = '<!-- CONTEXTBASE:END -->';
  const sIdx = next.indexOf(startTag);
  const eIdx = next.indexOf(endTag);
  if (sIdx !== -1 && eIdx > sIdx) {
    next = next.slice(0, sIdx) + CONTEXTBASE_RULE_BLOCK + next.slice(eIdx + endTag.length);
  } else {
    next = next.trimEnd() + '\n\n' + CONTEXTBASE_RULE_BLOCK + '\n';
  }
  next = next.replace(/\n{3,}/g, '\n\n').trim() + '\n';
  writeAtomic(planItem.file, next);
  return { file: planItem.file, removedBlocks: planItem.blocksToRemove.map((b) => b.id) };
}

/**
 * Planifica (solo lectura) la migracion de Gentle-AI y Ponytail hacia ContextBase puro.
 */
export function planMigration(options = {}) {
  const homeDir = resolveHome(options);
  const keepSet = new Set(Array.isArray(options.keepAgents) ? options.keepAgents : []);
  const installOrchestrator = options.installOrchestrator !== false;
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
        if (LEGACY_GENTLE_AGENT_RE.test(name) && !keepSet.has(name)) plan.agentsToRemove.push(name);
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

      if (installOrchestrator && !agents['cb-orchestrator']) {
        plan.installOrchestrator = 'cb-orchestrator';
      }
      if (installOrchestrator && parsed.default_agent === 'gentle-orchestrator') {
        plan.defaultAgentChange = { from: 'gentle-orchestrator', to: 'cb-orchestrator' };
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
    (plan.installOrchestrator ? 1 : 0) +
    (plan.addContextbasePermission ? 1 : 0) +
    (plan.ponytailStateFile ? 1 : 0) +
    plan.markdownPlans.length;

  return plan;
}

/**
 * Aplica la migracion segura con respaldos versionados. Sin `apply: true`, solo devuelve el plan.
 */
export function applyMigration(options = {}) {
  const plan = planMigration(options);
  if (!options.apply) {
    return { applied: false, dryRun: true, plan, backups: [], changes: [] };
  }

  const backups = [];
  const changes = [];
  const ocTarget = pickOpenCodeConfigPath(path.join(plan.homeDir, '.config', 'opencode'));

  if (plan.configExists && (plan.agentsToRemove.length || plan.mcpToRemove.length || plan.pluginsToRemove.length || plan.installOrchestrator || plan.defaultAgentChange || plan.addContextbasePermission)) {
    const raw = fs.readFileSync(ocTarget.file, 'utf8');
    const parsed = ocTarget.format === 'jsonc' ? readJsonc(ocTarget.file) : readJsonSafe(ocTarget.file);
    if (!parsed || typeof parsed !== 'object') {
      throw new Error(`No se pudo parsear ${ocTarget.file}; migracion cancelada sin tocar el archivo.`);
    }
    const bak = backupConfig(ocTarget.file);
    if (typeof bak === 'string') backups.push(bak);

    const nextAgents = { ...(parsed.agents && typeof parsed.agents === 'object' ? parsed.agents : {}) };
    for (const name of plan.agentsToRemove) delete nextAgents[name];
    if (plan.installOrchestrator) nextAgents['cb-orchestrator'] = buildContextBaseOrchestratorAgent();

    const nextMcp = parsed.mcp && typeof parsed.mcp === 'object' ? JSON.parse(JSON.stringify(parsed.mcp)) : {};
    if (nextMcp.servers && typeof nextMcp.servers === 'object') {
      for (const name of plan.mcpToRemove) delete nextMcp.servers[name];
    }

    const nextPlugins = (Array.isArray(parsed.plugins) ? parsed.plugins : []).filter(
      (p) => !(typeof p === 'string' && LEGACY_PLUGIN_RE.test(p))
    );

    if (ocTarget.format === 'jsonc') {
      let out = raw;
      if (plan.agentsToRemove.length || plan.installOrchestrator) out = setJsoncPath(out, ['agents'], nextAgents);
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
      if (plan.agentsToRemove.length || plan.installOrchestrator) next.agents = nextAgents;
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
      orchestratorInstalled: plan.installOrchestrator,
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

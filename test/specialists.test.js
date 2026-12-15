import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  SPECIALIST_CATALOG,
  detectSpecialistNeeds,
  provisionSpecialists,
  releaseSpecialists,
  readSpecialists,
  getSpecialistsStatus,
  collectSpecialistsState,
  specialistsForFiles
} from '../src/specialists.js';
import { buildSequentialSubagents, startWeb } from '../src/web.js';
import { collectState, buildDigest } from '../src/context.js';
import { autoEnsure, refreshSpecialists } from '../src/auto.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BIN = path.join(path.resolve(__dirname, '..'), 'bin', 'contextbase.js');

function tmp(prefix = 'cb-spec-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function writeFile(root, rel, content = '') {
  const abs = path.join(root, ...rel.split('/'));
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, content, 'utf8');
}

function frontendProject() {
  const dir = tmp('cb-spec-fe-');
  writeFile(dir, 'package.json', JSON.stringify({
    name: 'demo-ui',
    scripts: { test: 'vitest run' },
    dependencies: { react: '^18.2.0', 'react-dom': '^18.2.0' },
    devDependencies: { vite: '^5.0.0', vitest: '^1.0.0' }
  }, null, 2));
  writeFile(dir, 'src/App.tsx', 'export function App(){ return <main>hola</main>; }\n');
  writeFile(dir, 'src/main.tsx', 'export const boot = true;\n');
  writeFile(dir, 'test/App.test.tsx', 'export const ok = true;\n');
  return dir;
}

function backendMicroservicesProject() {
  const dir = tmp('cb-spec-be-');
  writeFile(dir, 'services/api/package.json', JSON.stringify({ name: 'api', dependencies: { express: '^4.19.0', pg: '^8.11.0' } }, null, 2));
  writeFile(dir, 'services/workers/package.json', JSON.stringify({ name: 'workers', dependencies: { fastify: '^4.26.0' } }, null, 2));
  writeFile(dir, 'services/api/server/index.js', 'export const server = true;\n');
  writeFile(dir, 'docker-compose.yml', 'services:\n  api:\n    build: .\n  workers:\n    build: .\n  redis:\n    image: redis:7\n');
  writeFile(dir, 'k8s/deployment.yaml', 'apiVersion: apps/v1\nkind: Deployment\nmetadata:\n  name: api\n');
  writeFile(dir, 'migrations/001_init.sql', 'CREATE TABLE users (id INTEGER PRIMARY KEY);\n');
  writeFile(dir, 'Dockerfile', 'FROM node:20-alpine\n');
  writeFile(dir, 'test/health.test.js', 'export const health = true;\n');
  return dir;
}

function baseContext(dir) {
  writeFile(dir, 'contextbase/fundamentos.md', '# Fundamentos\n\nProyecto de prueba.\n');
  writeFile(dir, 'contextbase/changelog.md', '# Changelog\n\n## Cambios Realizados\n');
  writeFile(dir, 'contextbase/tasklist.md', '# Tasklist\n\n## Tareas Pendientes / En Progreso\n\n- [ ] una\n');
  writeFile(dir, 'contextbase/componentes.md', '# Componentes\n- critical: 0\n- high: 0\n');
  // Reglas al dia y strands fresco para que el latido solo haga el trabajo de especialistas.
  const marker = '<!-- CONTEXTBASE:v1.5.0 -->';
  for (const rule of ['AGENTS.md', 'CLAUDE.md', '.cursorrules', '.windsurfrules']) writeFile(dir, rule, marker + '\n');
  writeFile(dir, 'contextbase/strands/context.json', '{}\n');
}

test('catalogo: los perfiles tienen contrato completo y sin duplicados', () => {
  const ids = SPECIALIST_CATALOG.map((item) => item.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const role of SPECIALIST_CATALOG) {
    assert.ok(role.name && role.focus && role.scope && role.color);
    assert.ok(Array.isArray(role.checklist) && role.checklist.length >= 3);
  }
});

test('deteccion: proyecto frontend puro activa frontend y testing, no backend ni microservicios', () => {
  const dir = frontendProject();
  try {
    const detection = detectSpecialistNeeds(dir);
    const ids = detection.needs.map((need) => need.id);
    assert.deepEqual(ids, ['frontend', 'testing']);
    assert.ok(!ids.includes('backend'));
    assert.ok(!ids.includes('microservices'));
    const frontend = detection.needs.find((need) => need.id === 'frontend');
    assert.ok(frontend.evidence.some((item) => item.includes('react')));
    assert.ok(frontend.evidence.some((item) => item.includes('src/App.tsx')));
    assert.ok(detection.fingerprint.length >= 16);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('deteccion: microservicios backend activan backend, microservicios, database, devops y testing sin frontend', () => {
  const dir = backendMicroservicesProject();
  try {
    const detection = detectSpecialistNeeds(dir);
    const ids = detection.needs.map((need) => need.id);
    for (const expected of ['backend', 'microservices', 'database', 'devops', 'testing']) {
      assert.ok(ids.includes(expected), `falta ${expected} en ${ids.join(', ')}`);
    }
    for (const forbidden of ['frontend', 'mobile', 'data', 'cli']) {
      assert.ok(!ids.includes(forbidden), `no deberia activar ${forbidden} en un backend puro`);
    }
    const micro = detection.needs.find((need) => need.id === 'microservices');
    assert.ok(micro.evidence.some((item) => item.includes('docker-compose')));
    assert.ok(micro.evidence.some((item) => item.includes('manifiestos de servicio')));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('deteccion: proyecto vacio no activa especialistas', () => {
  const dir = tmp('cb-spec-empty-');
  try {
    const detection = detectSpecialistNeeds(dir);
    assert.equal(detection.needs.length, 0);
    const res = provisionSpecialists(dir);
    assert.equal(res.changed, false);
    assert.equal(res.roles.length, 0);
    assert.equal(fs.existsSync(path.join(dir, 'contextbase', 'specialists')), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
test('provision: escribe manifiesto, plan y briefs con evidencia; segunda pasada es idempotente', () => {
  const dir = frontendProject();
  try {
    const res = provisionSpecialists(dir);
    assert.equal(res.changed, true);
    assert.deepEqual(res.added, ['frontend', 'testing']);
    assert.deepEqual(res.roles.map((role) => role.id), ['frontend', 'testing']);
    assert.equal(res.conflicts.length, 0);
    const manifestPath = path.join(dir, 'contextbase', 'specialists', 'active.json');
    const planPath = path.join(dir, 'contextbase', 'specialists', 'plan.md');
    assert.equal(fs.existsSync(manifestPath), true);
    assert.equal(fs.existsSync(planPath), true);
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    assert.equal(manifest.scope, 'project-temporary');
    assert.equal(manifest.roles[0].evidence.length > 0, true);
    const brief = fs.readFileSync(path.join(dir, 'contextbase', 'specialists', 'frontend.md'), 'utf8');
    assert.ok(brief.startsWith('<!-- CONTEXTBASE:SPECIALIST role=frontend -->'));
    assert.ok(brief.includes('Evidencia de necesidad'));
    assert.ok(brief.includes('react'));
    const plan = fs.readFileSync(planPath, 'utf8');
    assert.ok(plan.includes('Plan de Cuadrilla Temporal de Especialistas'));
    assert.ok(plan.includes('contextbase specialists release'));
    assert.deepEqual(collectSpecialistsState(dir).roles.map((role) => role.id), ['frontend', 'testing']);

    const before = fs.readFileSync(manifestPath, 'utf8');
    const second = provisionSpecialists(dir);
    assert.equal(second.changed, false);
    assert.deepEqual(second.added, []);
    assert.deepEqual(second.kept, ['frontend', 'testing']);
    assert.equal(fs.readFileSync(manifestPath, 'utf8'), before, 'no debe reescribir el manifiesto sin cambios');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('provision: conflicto con archivo del usuario no lo pisa y lo reporta', () => {
  const dir = frontendProject();
  try {
    const userFile = path.join(dir, 'contextbase', 'specialists', 'frontend.md');
    fs.mkdirSync(path.dirname(userFile), { recursive: true });
    fs.writeFileSync(userFile, '# nota del usuario\n', 'utf8');
    const res = provisionSpecialists(dir);
    assert.ok(res.conflicts.some((item) => item.path === 'contextbase/specialists/frontend.md'));
    assert.equal(fs.readFileSync(userFile, 'utf8'), '# nota del usuario\n');
    assert.deepEqual(res.roles.map((role) => role.id), ['testing']);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('release: retira solo archivos con marca, conserva los del usuario y suprime el latido hasta que cambie la necesidad', () => {
  const dir = frontendProject();
  try {
    provisionSpecialists(dir);
    const userFile = path.join(dir, 'contextbase', 'specialists', 'mi-nota.md');
    fs.writeFileSync(userFile, '# mia\n', 'utf8');
    const res = releaseSpecialists(dir);
    assert.ok(res.filesRemoved.includes('contextbase/specialists/frontend.md'));
    assert.ok(res.filesRemoved.includes('contextbase/specialists/testing.md'));
    assert.ok(res.filesRemoved.includes('contextbase/specialists/plan.md'));
    assert.ok(res.filesRemoved.includes('contextbase/specialists/active.json'));
    assert.deepEqual(res.released.sort(), ['frontend', 'testing']);
    assert.equal(fs.existsSync(userFile), true, 'el archivo del usuario no se toca');
    assert.equal(fs.existsSync(path.join(dir, 'contextbase', 'specialists', 'frontend.md')), false);
    assert.equal(readSpecialists(dir), null);
    assert.equal(fs.existsSync(path.join(dir, 'contextbase', 'specialists', 'released.json')), true);

    // El latido automatico respeta el retiro mientras la necesidad no cambie
    const auto = provisionSpecialists(dir, { auto: true });
    assert.equal(auto.changed, false);
    assert.equal(auto.roles.length, 0);
    assert.equal(fs.existsSync(path.join(dir, 'contextbase', 'specialists', 'frontend.md')), false);

    // Provision manual vuelve a contratar y limpia la supresion
    const manual = provisionSpecialists(dir);
    assert.equal(manual.changed, true);
    assert.deepEqual(manual.added, ['frontend', 'testing']);
    assert.equal(fs.existsSync(path.join(dir, 'contextbase', 'specialists', 'released.json')), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('release: si la necesidad cambia, el latido vuelve a provisionar automaticamente', () => {
  const dir = frontendProject();
  try {
    provisionSpecialists(dir);
    releaseSpecialists(dir);
    const skipped = provisionSpecialists(dir, { auto: true });
    assert.equal(skipped.changed, false);

    // Nueva necesidad: aparece Dockerfile (la huella global cambia)
    writeFile(dir, 'Dockerfile', 'FROM node:20-alpine\n');
    const auto = provisionSpecialists(dir, { auto: true });
    assert.equal(auto.changed, true);
    const ids = auto.roles.map((role) => role.id);
    assert.ok(ids.includes('devops'), `debe contratar devops: ${ids.join(', ')}`);
    assert.ok(ids.includes('frontend'));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('provision: poda automatica de roles que dejan de necesitarse', () => {
  const dir = frontendProject();
  try {
    const first = provisionSpecialists(dir);
    assert.ok(first.roles.some((role) => role.id === 'frontend'));
    // Quitar la evidencia frontend (deps + archivos UI)
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'solo-node', scripts: { test: 'vitest run' }, devDependencies: { vitest: '^1.0.0' } }, null, 2));
    fs.rmSync(path.join(dir, 'src'), { recursive: true, force: true });
    fs.rmSync(path.join(dir, 'test'), { recursive: true, force: true });
    const second = provisionSpecialists(dir);
    assert.ok(second.released.includes('frontend'));
    assert.equal(fs.existsSync(path.join(dir, 'contextbase', 'specialists', 'frontend.md')), false);
    const ids = second.roles.map((role) => role.id);
    assert.ok(!ids.includes('frontend'));
    assert.ok(ids.includes('testing'));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('proyeccion OpenCode, Kilo y Claude: crea agentes subagentes cb-*.md en cada host y los retira con release', () => {
  const dir = frontendProject();
  try {
    fs.mkdirSync(path.join(dir, '.opencode'), { recursive: true });
    fs.mkdirSync(path.join(dir, '.kilo'), { recursive: true });
    fs.mkdirSync(path.join(dir, '.claude'), { recursive: true });
    const res = provisionSpecialists(dir);
    const opencodeFile = path.join(dir, '.opencode', 'agents', 'cb-frontend.md');
    const kiloFile = path.join(dir, '.kilo', 'agents', 'cb-frontend.md');
    const claudeFile = path.join(dir, '.claude', 'agents', 'cb-frontend.md');
    for (const hostFile of [opencodeFile, kiloFile, claudeFile]) {
      assert.equal(fs.existsSync(hostFile), true, `debe existir ${hostFile}`);
      const text = fs.readFileSync(hostFile, 'utf8');
      assert.equal(text.startsWith('---\n'), true, 'frontmatter debe ir primero');
      assert.ok(text.includes('<!-- CONTEXTBASE:SPECIALIST role=frontend -->'));
    }
    assert.ok(fs.readFileSync(opencodeFile, 'utf8').includes('mode: subagent'));
    assert.ok(fs.readFileSync(kiloFile, 'utf8').includes('mode: subagent'));
    const claudeText = fs.readFileSync(claudeFile, 'utf8');
    assert.ok(claudeText.includes('name: cb-frontend'));
    assert.ok(!claudeText.includes('mode: subagent'), 'Claude Code usa name/description, no mode');
    const manifest = readSpecialists(dir);
    for (const rel of ['.opencode/agents/cb-frontend.md', '.kilo/agents/cb-frontend.md', '.claude/agents/cb-frontend.md']) {
      assert.ok(manifest.ownedFiles.some((entry) => entry.path === rel), `ownedFiles debe incluir ${rel}`);
    }
    const frontendRole = manifest.roles.find((role) => role.id === 'frontend');
    assert.ok(frontendRole.hostFiles.includes('.opencode/agents/cb-frontend.md'));
    assert.ok(frontendRole.hostFiles.includes('.kilo/agents/cb-frontend.md'));
    assert.ok(frontendRole.hostFiles.includes('.claude/agents/cb-frontend.md'));
    const status = getSpecialistsStatus(dir);
    assert.ok(status.hosts.includes('opencode') && status.hosts.includes('kilo') && status.hosts.includes('claude'));

    releaseSpecialists(dir);
    assert.equal(fs.existsSync(opencodeFile), false);
    assert.equal(fs.existsSync(kiloFile), false);
    assert.equal(fs.existsSync(claudeFile), false);
    assert.equal(fs.existsSync(path.join(dir, 'contextbase', 'specialists', 'frontend.md')), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('fallback universal: hosts sin contrato nativo usan briefs canonicos, plan y digest (Cursor/Codex/etc.)', () => {
  const dir = frontendProject();
  try {
    fs.mkdirSync(path.join(dir, '.cursor', 'rules'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'codex.toml'), 'model = "x"\n', 'utf8');
    provisionSpecialists(dir);
    const status = getSpecialistsStatus(dir);
    assert.deepEqual(status.hosts, []);
    assert.equal(fs.existsSync(path.join(dir, '.cursor', 'agents')), false);
    for (const role of status.active) {
      assert.equal(fs.existsSync(path.join(dir, role.file)), true, `brief canonico ${role.file} debe existir`);
    }
    const digest = buildDigest(collectState(dir), '1.5.0');
    assert.ok(digest.includes('## Cuadrilla de Especialistas (temporal)'));
    const spec = buildSequentialSubagents({
      run: 'r1',
      workerId: 'w1',
      spiderName: 'arana-1',
      preySegment: 'UI',
      assignedFiles: ['src/App.tsx'],
      specialists: specialistsForFiles(dir, ['src/App.tsx'])
    });
    assert.ok(spec.specialists.some((item) => item.id === 'frontend'));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('proyeccion Kilo: detecta kilo.json del proyecto, respeta conflicto ajeno y retira solo lo propio', () => {
  const dir = frontendProject();
  try {
    writeFile(dir, 'kilo.json', '{ "permission": { "contextbase_*": "allow" } }\n');
    const kiloFile = path.join(dir, '.kilo', 'agents', 'cb-frontend.md');
    fs.mkdirSync(path.dirname(kiloFile), { recursive: true });
    fs.writeFileSync(kiloFile, '# agente propio del usuario\n', 'utf8');
    const res = provisionSpecialists(dir);
    assert.ok(res.conflicts.some((item) => item.path === '.kilo/agents/cb-frontend.md'));
    assert.equal(fs.readFileSync(kiloFile, 'utf8'), '# agente propio del usuario\n');
    assert.equal(fs.existsSync(path.join(dir, 'contextbase', 'specialists', 'frontend.md')), true);
    const manifest = readSpecialists(dir);
    const frontendRole = manifest.roles.find((role) => role.id === 'frontend');
    assert.ok(!frontendRole.hostFiles.includes('.kilo/agents/cb-frontend.md'));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('specialistsForFiles: asigna perfiles activos segun el archivo del hilo', () => {
  const dir = backendMicroservicesProject();
  try {
    provisionSpecialists(dir);
    const manifest = readSpecialists(dir);
    const roles = manifest.roles;
    const db = specialistsForFiles(dir, ['migrations/001_init.sql'], roles);
    assert.ok(db.some((role) => role.id === 'database'));
    const devops = specialistsForFiles(dir, ['Dockerfile'], roles);
    assert.ok(devops.some((role) => role.id === 'devops'));
    const micro = specialistsForFiles(dir, ['docker-compose.yml'], roles);
    assert.ok(micro.some((role) => role.id === 'microservices'));
    const backend = specialistsForFiles(dir, ['services/api/server/index.js'], roles);
    assert.ok(backend.some((role) => role.id === 'backend'));
    assert.deepEqual(specialistsForFiles(dir, ['README.md'], roles), []);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('subagentes: buildSequentialSubagents inyecta los especialistas en el constructor', () => {
  const spec = buildSequentialSubagents({
    run: 'r1',
    workerId: 'w1',
    spiderName: 'arana-1',
    preySegment: 'mejorar UI',
    assignedFiles: ['src/App.tsx'],
    specialists: [{ id: 'frontend', name: 'Especialista Frontend', focus: 'UI', brief: 'contextbase/specialists/frontend.md' }]
  });
  assert.equal(spec.specialists.length, 1);
  assert.equal(spec.specialists[0].id, 'frontend');
  assert.deepEqual(spec.sequence[1].specialistProfiles, ['frontend']);
  assert.ok(spec.sequence[1].specialistBriefs.includes('contextbase/specialists/frontend.md'));
  assert.ok(spec.sequence[1].specialistDirectives[0].includes('frontend'));
  assert.ok(spec.sequence[0].allowedInputs.includes('contextbase/specialists/frontend.md'));
  assert.equal(spec.sequence.length, 3);
  assert.equal(spec.allowNestedSubagents, false);
});
test('startWeb: provisiona la cuadrilla sola, la inyecta en subagents.json y la hidrata en el worktree', () => {
  const dir = frontendProject();
  fs.mkdirSync(path.join(dir, '.kilo'), { recursive: true });
  fs.mkdirSync(path.join(dir, '.claude'), { recursive: true });
  const deps = {
    exec(args, o = {}) {
      if (args[0] === 'worktree' && args[1] === 'add') {
        fs.mkdirSync(path.join(dir, args[2]), { recursive: true });
        return '';
      }
      if (args[0] === 'diff' && args[1] === '--name-only') return '';
      if (args[0] === 'merge-tree') return 'clean-tree';
      if (args[0] === 'log') return String(Math.floor(Date.now() / 1000));
      if (args[0] === 'status') return '';
      return '';
    },
    spawn() { return { pid: 4242 }; },
    runAgent() { return '{}'; },
    alive() { return true; },
    kill() {}
  };
  try {
    const out = startWeb({ cwd: dir, prey: 'Mejorar App.tsx', spiders: 1, agent: 'opencode', base: 'main' }, deps);
    assert.equal(out.spiders.length, 1);
    const w = out.spiders[0];
    assert.ok(Array.isArray(w.specialists) && w.specialists.includes('frontend'));
    assert.equal(fs.existsSync(path.join(dir, 'contextbase', 'specialists', 'frontend.md')), true);
    const spec = JSON.parse(fs.readFileSync(path.join(dir, w.subagents), 'utf8'));
    assert.ok(spec.specialists.some((item) => item.id === 'frontend'));
    assert.ok(spec.sequence[1].specialistProfiles.includes('frontend'));
    assert.equal(fs.existsSync(path.join(dir, w.worktree, 'contextbase', 'specialists', 'frontend.md')), true);
    assert.equal(fs.existsSync(path.join(dir, w.worktree, '.kilo', 'agents', 'cb-frontend.md')), true);
    assert.equal(fs.existsSync(path.join(dir, w.worktree, '.claude', 'agents', 'cb-frontend.md')), true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('digest: muestra la seccion de cuadrilla solo cuando hay especialistas activos', () => {
  const dir = frontendProject();
  try {
    const before = buildDigest(collectState(dir), '1.5.0');
    assert.equal(before.includes('Cuadrilla de Especialistas'), false);
    provisionSpecialists(dir);
    const state = collectState(dir);
    assert.equal(state.specialists.count, 2);
    const digest = buildDigest(state, '1.5.0');
    assert.ok(digest.includes('## Cuadrilla de Especialistas (temporal)'));
    assert.ok(digest.includes('frontend, testing'));
    assert.ok(digest.includes('contextbase specialists release'));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('latido: autoEnsure y refreshSpecialists provisionan segun necesidad y reportan el estado', () => {
  const dir = frontendProject();
  baseContext(dir);
  try {
    const res = autoEnsure(dir, { specialists: true });
    assert.equal(res.skipped, undefined);
    assert.equal(typeof res.specialistsRefreshed, 'boolean');
    assert.equal(res.specialistsRefreshed, true);
    assert.equal(fs.existsSync(path.join(dir, 'contextbase', 'specialists', 'frontend.md')), true);
    const status = getSpecialistsStatus(dir);
    assert.ok(status.active.some((role) => role.id === 'frontend'));
    const again = refreshSpecialists(dir, { specialists: true });
    assert.equal(again, false, 'sin cambios no debe reportar refresco');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

async function runSpecialistsInProcess(args, cwd) {
  const { runExtra } = await import('../src/cli_extra.js');
  const logs = [];
  const original = console.log;
  console.log = (...items) => logs.push(items.join(' '));
  try {
    await runExtra('specialists', ['specialists', ...args], cwd);
  } finally {
    console.log = original;
  }
  return JSON.parse(logs.join('\n'));
}

test('CLI specialists: plan, provision, status y release responden JSON y validan subcomandos', async () => {
  const dir = frontendProject();
  try {
    const planJson = await runSpecialistsInProcess(['plan', '--json'], dir);
    assert.ok(planJson.needs.some((need) => need.id === 'frontend'));

    const provJson = await runSpecialistsInProcess(['provision', '--json'], dir);
    assert.equal(provJson.changed, true);
    assert.ok(provJson.roles.some((role) => role.id === 'frontend'));

    const statusJson = await runSpecialistsInProcess(['status', '--json'], dir);
    assert.ok(statusJson.active.some((role) => role.id === 'frontend'));

    const releaseJson = await runSpecialistsInProcess(['release', '--json'], dir);
    assert.ok(releaseJson.filesRemoved.includes('contextbase/specialists/frontend.md'));

    // El contrato de exit code se verifica contra el binario real.
    const invalid = spawnSync(process.execPath, [BIN, 'specialists', 'inventado'], { cwd: dir, encoding: 'utf8', timeout: 30000 });
    assert.equal(invalid.status, 2, 'subcomando invalido debe salir 2');
    assert.ok(invalid.stderr.includes('CB_USAGE'));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
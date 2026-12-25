import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { getFastProjectIndex, introspectProject, callersOf } from '../src/introspect.js';
import { deduceScenarios, verifyScenarioCoverage } from '../src/scenarios.js';
import { egmUnifiedVerify } from '../src/egm.js';
import { installSkill } from '../src/installer.js';

const BIN = fileURLToPath(new URL('../bin/contextbase.js', import.meta.url));

function tmp(prefix = 'cb-is-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function runCli(cwd, args) {
  try {
    const stdout = execFileSync(process.execPath, [BIN, ...args], {
      cwd,
      encoding: 'utf8',
      windowsHide: true,
      timeout: 10000,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return { status: 0, stdout, stderr: '' };
  } catch (err) {
    return {
      status: typeof err.status === 'number' ? err.status : 1,
      stdout: String(err.stdout || ''),
      stderr: String(err.stderr || ''),
    };
  }
}

test('introspect: escala micro, exclusion de secretos, hotspots y callersOf', () => {
  const dir = tmp('cb-intro-micro-');
  try {
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'micro', main: 'src/index.js', bin: { micro: 'bin/micro.js' } }));
    fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'bin'), { recursive: true });
    fs.writeFileSync(path.join(dir, '.env'), 'SECRET=123456\n');
    fs.writeFileSync(path.join(dir, 'src/util.js'), 'export function clean(x) { return String(x).trim(); }\n');
    fs.writeFileSync(path.join(dir, 'src/index.js'), 'import { clean } from "./util.js";\napp.get("/health", () => clean("ok"));\n');
    fs.writeFileSync(path.join(dir, 'bin/micro.js'), 'import "./../src/index.js";\n');

    const idx = getFastProjectIndex(dir, { persist: false });
    assert.equal(idx.scale, 'micro');
    assert.equal(idx.files.includes('.env'), false);

    const report = introspectProject(dir, { goal: 'health endpoint', persist: true });
    assert.equal(report.scale, 'micro');
    assert.ok(report.boundaries.examined.includes('src/index.js'));
    assert.ok(report.surfaces.routes.some((r) => r.path === '/health'));
    assert.ok(report.surfaces.cliCommands.some((c) => c.command === 'micro'));
    assert.ok(report.hotspots.length >= 1);

    const callers = callersOf(dir, 'src/util.js', { introspection: report });
    assert.deepEqual(callers.directImporters, ['src/index.js']);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('introspect: clasifica monorepo y acota alcance (notExamined)', () => {
  const dir = tmp('cb-intro-mono-');
  try {
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'mono', workspaces: ['packages/*'] }));
    for (const name of ['api', 'web', 'shared']) {
      const pdir = path.join(dir, 'packages', name);
      fs.mkdirSync(pdir, { recursive: true });
      fs.writeFileSync(path.join(pdir, 'package.json'), JSON.stringify({ name }));
      fs.writeFileSync(path.join(pdir, 'index.js'), `export const mod = "${name}";\n`);
    }
    const report = introspectProject(dir, { maxInspectFiles: 1, persist: false });
    assert.equal(report.scale, 'monorepo');
    assert.equal(report.boundaries.scopeMode, 'sliced');
    assert.ok(report.boundaries.notExaminedCount >= 1);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('scenarios: deduce Happy + Unhappy Path y detecta riesgos o falta de cobertura', () => {
  const dir = tmp('cb-scen-');
  try {
    fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'src/runner.js'), [
      'import fs from "node:fs";',
      'import { spawn } from "node:child_process";',
      'export function run() {',
      '  const cfg = JSON.parse(fs.readFileSync("cfg.json", "utf8"));',
      '  return spawn(cfg.bin, []);',
      '}',
    ].join('\n'));

    const deduced = deduceScenarios(dir, { files: ['src/runner.js'], persist: true });
    assert.ok(deduced.goal.length > 0);
    assert.ok(deduced.happyPaths.length >= 1);
    assert.ok(deduced.unhappyPaths.length >= 2);
    assert.ok(fs.existsSync(path.join(dir, 'contextbase', 'scenarios', 'latest.json')));

    const risky = verifyScenarioCoverage(dir, { files: ['src/runner.js'] });
    assert.equal(risky.verdict, 'FIX_RISKS');
    assert.ok(risky.risks.some((r) => r.id === 'spawn-no-error-handler'));
    assert.ok(risky.risks.some((r) => r.id === 'raw-json-parse-read'));

    // Corregir código, pero dejar solo prueba Happy
    fs.writeFileSync(path.join(dir, 'src/runner.js'), [
      'import fs from "node:fs";',
      'export function readCfg(p) {',
      '  try { return JSON.parse(fs.readFileSync(p, "utf8")); } catch { return {}; }',
      '}',
    ].join('\n'));
    fs.mkdirSync(path.join(dir, 'test'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'test/runner.test.js'), 'import assert from "node:assert/strict"; assert.equal(1, 1);\n');

    const onlyHappy = verifyScenarioCoverage(dir, { files: ['src/runner.js'] });
    assert.equal(onlyHappy.verdict, 'NEEDS_UNHAPPY_COVERAGE');

    // Agregar prueba Unhappy -> READY
    fs.writeFileSync(path.join(dir, 'test/runner.test.js'), [
      'import assert from "node:assert/strict";',
      'assert.equal(1, 1);',
      '// invalid missing corrupt input',
      'assert.throws(() => { throw new Error("invalid"); });',
    ].join('\n'));

    const ready = verifyScenarioCoverage(dir, { files: ['src/runner.js'] });
    assert.equal(ready.verdict, 'READY');
    assert.equal(ready.readinessScore, 100);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('egmUnifiedVerify: PASS en micro-repo sin docs y FAIL con riesgos criticos', () => {
  const dir = tmp('cb-egm-u-');
  try {
    fs.writeFileSync(path.join(dir, 'app.js'), 'export function add(a, b) { return a + b; }\n');
    fs.mkdirSync(path.join(dir, 'test'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'test/app.test.js'), 'import assert from "node:assert/strict"; assert.equal(1, 1); assert.throws(() => { throw new Error("bad"); });\n');

    const clean = egmUnifiedVerify(dir, { files: ['app.js'], persist: false });
    assert.equal(clean.checks.docs.applicable, false);
    assert.equal(clean.verdict, 'PASS');

    fs.writeFileSync(path.join(dir, 'app.js'), 'export function bad(x) { return eval(x); }\n');
    const bad = egmUnifiedVerify(dir, { files: ['app.js'], persist: false });
    assert.equal(bad.verdict, 'FAIL');
    assert.ok(bad.blockers >= 1);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('CLI introspect, scenarios, egm unified (exit 0/1/2) y poda en installSkill', () => {
  const dir = tmp('cb-cli-v3-');
  const fakeHome = tmp('cb-home-v3-');
  try {
    fs.writeFileSync(path.join(dir, 'index.js'), 'export const value = 1;\n');
    fs.mkdirSync(path.join(dir, 'test'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'test/index.test.js'), 'import assert from "node:assert/strict"; assert.equal(1, 1); assert.throws(() => { throw new Error("invalid"); });\n');

    const rIntro = runCli(dir, ['introspect', '--json']);
    assert.equal(rIntro.status, 0);
    assert.equal(JSON.parse(rIntro.stdout).scale, 'micro');

    const rIntroBad = runCli(dir, ['introspect', '--callers']);
    assert.equal(rIntroBad.status, 2);

    const rScen = runCli(dir, ['scenarios', '--goal', 'validar api', '--json']);
    assert.equal(rScen.status, 0);
    assert.ok(JSON.parse(rScen.stdout).unhappyPaths.length >= 1);

    const rEgm = runCli(dir, ['egm', 'unified', '--files', 'index.js', '--json']);
    assert.equal(rEgm.status, 0);
    assert.equal(JSON.parse(rEgm.stdout).verdict, 'PASS');

    // Simular skills obsoletas en fakeHome y verificar poda total
    const obsLean = path.join(fakeHome, '.agents', 'skills', 'contextbase-lean');
    const obsSdd = path.join(fakeHome, '.config', 'opencode', 'skills', 'contextbase-sdd');
    const obsEgm = path.join(fakeHome, '.gemini', 'config', 'skills', 'contextbase-egm');
    fs.mkdirSync(obsLean, { recursive: true });
    fs.mkdirSync(obsSdd, { recursive: true });
    fs.mkdirSync(obsEgm, { recursive: true });
    fs.writeFileSync(path.join(obsLean, 'SKILL.md'), 'old');
    fs.writeFileSync(path.join(obsSdd, 'SKILL.md'), 'old');
    fs.writeFileSync(path.join(obsEgm, 'SKILL.md'), 'old');

    installSkill('global', dir, fakeHome);
    assert.equal(fs.existsSync(obsLean), false);
    assert.equal(fs.existsSync(obsSdd), false);
    assert.equal(fs.existsSync(obsEgm), false);
    assert.equal(fs.existsSync(path.join(fakeHome, '.agents', 'skills', 'contextbase', 'SKILL.md')), true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(fakeHome, { recursive: true, force: true });
  }
});

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  buildProjectProfile,
  routeProblem,
  applyMigration,
  cleanProjectRedundancy,
  runAutonomousPipeline,
  discoverCapabilities,
} from '../src/adapt.js';

function tmp(prefix = 'cb-adapt-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test('adapt: buildProjectProfile y routeProblem en distintos ecosistemas', () => {
  const pyDir = tmp('cb-adapt-py-');
  const goDir = tmp('cb-adapt-go-');
  try {
    fs.writeFileSync(path.join(pyDir, 'pyproject.toml'), '[project]\nname = "demo"\ndependencies = ["fastapi"]\n');
    const pyProfile = buildProjectProfile(pyDir, { persist: false });
    assert.ok(pyProfile.ecosystems.includes('python'));
    assert.equal(pyProfile.commands.test, 'pytest');
    assert.equal(pyProfile.hasGit, false);

    fs.writeFileSync(path.join(goDir, 'go.mod'), 'module example.com/demo\n');
    const goProfile = buildProjectProfile(goDir, { persist: false });
    assert.ok(goProfile.ecosystems.includes('go'));
    assert.equal(goProfile.commands.test, 'go test ./...');

    const route = routeProblem(pyDir, 'implementar api y ui en paralelo');
    assert.equal(route.complexity, 'parallel');
    assert.equal(route.useTelarana, true);
    assert.ok(route.verificationGates.includes('egm'));
    assert.ok(route.verificationGates.includes('scenarios'));
    assert.ok(route.scenarios.happyPaths.length >= 1);
    assert.ok(route.scenarios.unhappyPaths.length >= 1);
  } finally {
    fs.rmSync(pyDir, { recursive: true, force: true });
    fs.rmSync(goDir, { recursive: true, force: true });
  }
});

test('adapt: planMigration y applyMigration eliminan orquestadores y restauran build', () => {
  const home = tmp('cb-mig-home-');
  try {
    const ocDir = path.join(home, '.config', 'opencode');
    fs.mkdirSync(ocDir, { recursive: true });
    const cfgPath = path.join(ocDir, 'opencode.jsonc');
    fs.writeFileSync(cfgPath, JSON.stringify({
      $schema: 'https://opencode.ai/config.json',
      default_agent: 'gentle-orchestrator',
      permissions: [{ action: 'read', resource: '*', effect: 'allow' }],
      plugins: ['@dietrichgebert/ponytail', 'opencode-beads', 'mi-plugin-custom'],
      agents: {
        build: { color: '#ef4444' },
        'gentle-orchestrator': { mode: 'primary', system: 'old' },
        'cb-orchestrator': { mode: 'primary', system: 'legacy cb' },
        'sdd-apply': { mode: 'subagent' },
        'jd-judge-a': { mode: 'subagent' },
        'review-risk': { mode: 'subagent' },
      },
      mcp: {
        servers: {
          contextbase: { type: 'local', command: ['node', 'cb.js', 'mcp'], enabled: true },
          engram: { type: 'local', command: ['engram', 'mcp'], enabled: true },
          beads: { type: 'local', command: ['beads', 'mcp'], enabled: true },
          playwright: { type: 'local', command: ['npx', 'playwright'], enabled: true },
        },
      },
    }, null, 2));
    fs.writeFileSync(path.join(ocDir, '.ponytail-active'), 'full', 'utf8');
    fs.writeFileSync(path.join(ocDir, 'AGENTS.md'), [
      '<!-- gentle-ai:persona -->\nold persona\n<!-- /gentle-ai:persona -->',
      '<!-- gentle-ai:engram-protocol -->\nold engram\n<!-- /gentle-ai:engram-protocol -->',
      '<!-- contextbase:start -->\nold legacy\n<!-- /contextbase -->',
      '<!-- antislop:start -->\nbroken\n<!-- antislop:end -->',
      '<!-- vercel:start -->\nKEEP ME\n<!-- vercel:end -->',
      '<!-- CONTEXTBASE:START -->\n<!-- CONTEXTBASE:v1.5.0 -->\nold\n<!-- CONTEXTBASE:END -->',
    ].join('\n\n'));

    const dry = applyMigration({ homeDir: home, apply: false });
    assert.equal(dry.dryRun, true);
    assert.equal(dry.plan.mcpToRemove.includes('engram'), true);
    assert.equal(dry.plan.mcpToRemove.includes('beads'), true);
    assert.equal(dry.plan.pluginsToRemove.includes('@dietrichgebert/ponytail'), true);
    assert.equal(dry.plan.pluginsToRemove.includes('opencode-beads'), true);
    assert.equal(dry.plan.agentsToRemove.length, 5);
    assert.equal(dry.plan.defaultAgentChange.to, 'build');
    assert.equal(dry.plan.installOrchestrator, null);
    assert.equal(dry.plan.preservedMcp.includes('playwright'), true);

    const real = applyMigration({ homeDir: home, apply: true });
    assert.equal(real.applied, true);
    assert.ok(real.backups.length >= 2);

    const afterCfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    assert.equal(afterCfg.default_agent, 'build');
    assert.equal(afterCfg.agents['cb-orchestrator'], undefined);
    assert.equal(afterCfg.agents['gentle-orchestrator'], undefined);
    assert.ok(afterCfg.agents.build);
    assert.equal(afterCfg.mcp.servers.engram, undefined);
    assert.equal(afterCfg.mcp.servers.beads, undefined);
    assert.ok(afterCfg.mcp.servers.playwright);
    assert.deepEqual(afterCfg.plugins, ['mi-plugin-custom']);
    assert.ok(afterCfg.permissions.some((p) => p.action === 'contextbase_*'));
    assert.equal(fs.existsSync(path.join(ocDir, '.ponytail-active')), false);

    const afterMd = fs.readFileSync(path.join(ocDir, 'AGENTS.md'), 'utf8');
    assert.ok(afterMd.includes('KEEP ME'));
    assert.equal(afterMd.includes('old persona'), false);
    assert.equal(afterMd.includes('old engram'), false);
    assert.equal(afterMd.includes('broken'), false);
    assert.ok(afterMd.includes('<!-- CONTEXTBASE:v3.0.0 -->'));
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('adapt: cleanProjectRedundancy, runAutonomousPipeline y discoverCapabilities', () => {
  const dir = tmp('cb-adapt-v3-');
  const home = tmp('cb-adapt-home-');
  try {
    fs.mkdirSync(path.join(dir, '.opencode', 'rules'), { recursive: true });
    fs.mkdirSync(path.join(dir, '.opencode', 'skills', 'contextbase-lean'), { recursive: true });
    fs.mkdirSync(path.join(dir, '.opencode', 'skills', 'contextbase-sdd'), { recursive: true });
    fs.writeFileSync(path.join(dir, '.opencode', 'rules', 'contextbase.md'), 'dup');
    fs.writeFileSync(path.join(dir, '.opencode', 'skills', 'contextbase-lean', 'SKILL.md'), 'old');
    fs.writeFileSync(path.join(dir, '.opencode', 'skills', 'contextbase-sdd', 'SKILL.md'), 'old');
    fs.writeFileSync(path.join(dir, 'AGENTS.md'), [
      '<!-- CONTEXTBASE:START -->',
      'a',
      '<!-- CONTEXTBASE:END -->',
      '',
      '<!-- CONTEXTBASE:START -->',
      'b',
      '<!-- CONTEXTBASE:END -->',
    ].join('\n'));
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'demo', scripts: { test: 'node --test' } }));
    fs.writeFileSync(path.join(dir, 'index.js'), 'export const ok = true;\n');

    const cleaned = cleanProjectRedundancy(dir, { homeDir: home });
    assert.equal(cleaned.ok, true);
    assert.equal(fs.existsSync(path.join(dir, '.opencode', 'rules', 'contextbase.md')), false);
    assert.equal(fs.existsSync(path.join(dir, '.opencode', 'skills', 'contextbase-lean')), false);
    assert.equal(fs.existsSync(path.join(dir, '.opencode', 'skills', 'contextbase-sdd')), false);
    const mdAfter = fs.readFileSync(path.join(dir, 'AGENTS.md'), 'utf8');
    assert.equal((mdAfter.match(/<!-- CONTEXTBASE:START -->/g) || []).length, 1);

    const caps = discoverCapabilities('blueprint');
    assert.ok(caps.total >= 1);
    assert.equal(caps.capabilities[0].id, 'blueprint');

    const pipe = runAutonomousPipeline(dir, { goal: 'crear api de usuarios', homeDir: home });
    assert.ok(pipe.introspection);
    assert.ok(pipe.scenarios.happyPaths.length >= 1);
    assert.ok(pipe.scenarios.unhappyPaths.length >= 1);
    assert.ok(pipe.blueprint && pipe.blueprint.currentPhase);
    assert.equal(pipe.blueprint.currentPhase.id, 'terreno');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(home, { recursive: true, force: true });
  }
});

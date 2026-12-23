import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildProjectProfile, routeProblem, planMigration, applyMigration } from '../src/adapt.js';

function tmp(prefix = 'cb-adapt-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test('adapt: buildProjectProfile y routeProblem en distintos ecosistemas', () => {
  const pyDir = tmp('cb-adapt-py-');
  fs.writeFileSync(path.join(pyDir, 'pyproject.toml'), '[project]\nname = "demo"\ndependencies = ["fastapi"]\n');
  const pyProfile = buildProjectProfile(pyDir, { persist: false });
  assert.ok(pyProfile.ecosystems.includes('python'));
  assert.equal(pyProfile.commands.test, 'pytest');
  assert.equal(pyProfile.hasGit, false);

  const goDir = tmp('cb-adapt-go-');
  fs.writeFileSync(path.join(goDir, 'go.mod'), 'module example.com/demo\n');
  const goProfile = buildProjectProfile(goDir, { persist: false });
  assert.ok(goProfile.ecosystems.includes('go'));
  assert.equal(goProfile.commands.test, 'go test ./...');

  const route = routeProblem(pyDir, 'implementar api y ui en paralelo');
  assert.equal(route.complexity, 'parallel');
  assert.equal(route.useTelarana, true);
  assert.ok(route.verificationGates.includes('egm'));

  fs.rmSync(pyDir, { recursive: true, force: true });
  fs.rmSync(goDir, { recursive: true, force: true });
});

test('adapt: planMigration y applyMigration migran Gentle-AI y Ponytail preservando al usuario', () => {
  const home = tmp('cb-mig-home-');
  const ocDir = path.join(home, '.config', 'opencode');
  fs.mkdirSync(ocDir, { recursive: true });
  const cfgPath = path.join(ocDir, 'opencode.jsonc');
  fs.writeFileSync(cfgPath, JSON.stringify({
    $schema: 'https://opencode.ai/config.json',
    default_agent: 'gentle-orchestrator',
    permissions: [{ action: 'read', resource: '*', effect: 'allow' }],
    plugins: ['@dietrichgebert/ponytail', 'mi-plugin-custom'],
    agents: {
      build: { color: '#ef4444' },
      'gentle-orchestrator': { mode: 'primary', system: 'old' },
      'sdd-apply': { mode: 'subagent' },
      'jd-judge-a': { mode: 'subagent' },
      'review-risk': { mode: 'subagent' },
    },
    mcp: {
      servers: {
        contextbase: { type: 'local', command: ['node', 'cb.js', 'mcp'], enabled: true },
        engram: { type: 'local', command: ['engram', 'mcp'], enabled: true },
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
  assert.equal(dry.plan.pluginsToRemove.includes('@dietrichgebert/ponytail'), true);
  assert.equal(dry.plan.agentsToRemove.length, 4);
  assert.equal(dry.plan.preservedMcp.includes('playwright'), true);

  const real = applyMigration({ homeDir: home, apply: true });
  assert.equal(real.applied, true);
  assert.ok(real.backups.length >= 2);

  const afterCfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
  assert.equal(afterCfg.default_agent, 'cb-orchestrator');
  assert.ok(afterCfg.agents['cb-orchestrator']);
  assert.ok(afterCfg.agents.build);
  assert.equal(afterCfg.agents['gentle-orchestrator'], undefined);
  assert.equal(afterCfg.mcp.servers.engram, undefined);
  assert.ok(afterCfg.mcp.servers.playwright);
  assert.deepEqual(afterCfg.plugins, ['mi-plugin-custom']);
  assert.ok(afterCfg.permissions.some((p) => p.action === 'contextbase_*'));
  assert.equal(fs.existsSync(path.join(ocDir, '.ponytail-active')), false);

  const afterMd = fs.readFileSync(path.join(ocDir, 'AGENTS.md'), 'utf8');
  assert.ok(afterMd.includes('KEEP ME'));
  assert.equal(afterMd.includes('old persona'), false);
  assert.equal(afterMd.includes('old engram'), false);
  assert.equal(afterMd.includes('broken'), false);
  assert.ok(afterMd.includes('<!-- CONTEXTBASE:v2.0.0 -->'));

  fs.rmSync(home, { recursive: true, force: true });
});

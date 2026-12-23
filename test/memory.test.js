import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  memorySave,
  memorySearch,
  memoryGet,
  memoryUpdate,
  memoryReview,
  memorySessionSummary,
  memoryContext,
  memoryStats,
} from '../src/memory.js';

function tmp(prefix = 'cb-mem-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test('memory: save, dedup y upsert por topic_key', () => {
  const dir = tmp();
  const home = tmp('cb-mem-home-');
  const first = memorySave(dir, {
    title: 'Usar ESM puro',
    content: 'ContextBase no usa dependencias externas.',
    type: 'architecture',
    topic_key: 'arch/esm',
    tags: ['esm', 'zero-deps'],
  }, { homeDir: home });
  assert.equal(first.saved, true);
  assert.equal(first.action, 'created');
  assert.equal(first.entry.id, 1);

  const dup = memorySave(dir, {
    title: 'Usar ESM puro',
    content: 'ContextBase no usa dependencias externas.',
    type: 'architecture',
    topic_key: 'arch/esm',
  }, { homeDir: home });
  assert.equal(dup.deduplicated, true);
  assert.equal(dup.action, 'unchanged');

  const updated = memorySave(dir, {
    title: 'Usar ESM puro',
    content: 'ContextBase es ESM puro >= 18 sin dependencias externas.',
    type: 'architecture',
    topic_key: 'arch/esm',
  }, { homeDir: home });
  assert.equal(updated.action, 'updated');
  assert.equal(updated.entry.revision, 2);
  assert.equal(updated.entry.id, 1);

  fs.rmSync(dir, { recursive: true, force: true });
  fs.rmSync(home, { recursive: true, force: true });
});

test('memory: rechaza content no-string y protege rutas fuera del proyecto', () => {
  const dir = tmp();
  const home = tmp('cb-mem-home-');
  assert.throws(() => memorySave(dir, { title: 'Mal', content: { a: 1 } }, { homeDir: home }), /CB_MEMORY_SCHEMA/);
  assert.throws(() => memorySave(dir, { title: 'Escape', content: 'x', files: ['../fuera.js'] }, { homeDir: home }), /CB_PATH_ESCAPE/);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.rmSync(home, { recursive: true, force: true });
});

test('memory: busqueda BM25, deteccion de obsolescencia por archivo y review', () => {
  const dir = tmp();
  const home = tmp('cb-mem-home-');
  const srcFile = path.join(dir, 'auth.js');
  fs.writeFileSync(srcFile, 'export const v = 1;\n', 'utf8');

  const saved = memorySave(dir, {
    title: 'Tokens de sesion con expiracion',
    content: 'Los tokens vencen en 24h y se renuevan con refresh token.',
    type: 'decision',
    files: ['auth.js'],
    tags: ['auth', 'tokens'],
  }, { homeDir: home });

  const search = memorySearch(dir, { query: 'refresh tokens sesion' }, { homeDir: home });
  assert.ok(search.totalMatches >= 1);
  assert.equal(search.results[0].id, saved.entry.id);

  // Simular modificacion futura del archivo referenciado
  const future = new Date(Date.now() + 10000);
  fs.utimesSync(srcFile, future, future);

  const reviewList = memoryReview(dir, { action: 'list' }, { homeDir: home });
  assert.equal(reviewList.needsReviewCount, 1);
  assert.match(reviewList.items[0].staleReason, /modificado/);

  const marked = memoryReview(dir, { action: 'mark_reviewed', id: saved.entry.id }, { homeDir: home });
  assert.equal(marked.entry.status, 'active');

  const got = memoryGet(dir, { id: saved.entry.id }, { homeDir: home });
  assert.equal(got.title, 'Tokens de sesion con expiracion');

  const upd = memoryUpdate(dir, { id: saved.entry.id, content: 'Actualizado a 12h.' }, { homeDir: home });
  assert.equal(upd.revision, 2);

  fs.rmSync(dir, { recursive: true, force: true });
  fs.rmSync(home, { recursive: true, force: true });
});

test('memory: scope personal aislado, sessionSummary, context y stats', () => {
  const dir = tmp();
  const home = tmp('cb-mem-home-');

  memorySave(dir, {
    title: 'Preferencia de idioma',
    content: 'Documentacion siempre en espanol.',
    type: 'preference',
    scope: 'personal',
  }, { homeDir: home });

  memorySessionSummary(dir, {
    goal: 'Optimizar ContextBase',
    accomplished: ['motor memory'],
    nextSteps: ['motor lean'],
  }, { homeDir: home });

  const ctx = memoryContext(dir, { limit: 5 }, { homeDir: home });
  assert.ok(ctx.latestSummary);
  assert.equal(ctx.preferences.length, 1);

  const stats = memoryStats(dir, { homeDir: home });
  assert.equal(stats.project, 1);
  assert.equal(stats.personal, 1);

  // Guarda $HOME: scope project sobre home no escribe
  const homeRes = memorySave(home, { title: 'No', content: 'No debe crearse', scope: 'project' }, { homeDir: home });
  assert.equal(homeRes.skipped, 'home-directory');

  fs.rmSync(dir, { recursive: true, force: true });
  fs.rmSync(home, { recursive: true, force: true });
});

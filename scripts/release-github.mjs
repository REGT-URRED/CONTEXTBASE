import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let pkg;
try {
  pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
} catch (err) {
  console.error(`[release] no se pudo leer package.json: ${err && err.message ? err.message : err}`);
  process.exit(1);
}
const version = pkg.version;
const tag = `v${version}`;

function run(cmd, args, opts = {}) {
  return execFileSync(cmd, args, {
    cwd: root,
    encoding: 'utf8',
    shell: false,
    windowsHide: true,
    stdio: opts.stdio || 'inherit',
    ...opts,
  });
}

function runNpm(args, opts = {}) {
  if (process.platform === 'win32') {
    const comspec = process.env.ComSpec || 'cmd.exe';
    return run(comspec, ['/d', '/s', '/c', 'npm', ...args], opts);
  }
  return run('npm', args, opts);
}

console.log(`[release] version ${version} (${tag}) - verificacion local sin GitHub Actions`);

console.log('[release] 1/3 ejecutando suite de pruebas...');
run(process.execPath, ['--test', 'test/*.test.js']);

console.log('[release] 2/3 ejecutando puerta probabilistica del Arbitro (verify --rounds 2)...');
run(process.execPath, [path.join(root, 'bin', 'contextbase.js'), 'verify', '--rounds', '2']);

console.log('[release] 3/3 ejecutando control anti-slop...');
run(process.execPath, [path.join(root, 'bin', 'contextbase.js'), 'slop']);

console.log('[release] empaquetando tarball npm...');
const packed = runNpm(['pack', '--silent'], { stdio: ['ignore', 'pipe', 'inherit'] }).trim().split(/\r?\n/).pop();
const src = path.join(root, packed);
const stable = path.join(root, 'contextbase.tgz');
fs.copyFileSync(src, stable);
console.log(`[release] ${packed} -> contextbase.tgz`);

console.log('[release] publicando en GitHub Releases (requiere GH_TOKEN con permiso de escritura)...');
try {
  run('gh', ['release', 'view', tag], { stdio: 'ignore' });
  run('gh', ['release', 'upload', tag, 'contextbase.tgz', '--clobber']);
  console.log(`[release] subido contextbase.tgz a release existente ${tag}`);
} catch {
  run('gh', ['release', 'create', tag, 'contextbase.tgz', '--title', tag, '--generate-notes']);
  console.log(`[release] creado GitHub release ${tag} con contextbase.tgz`);
}

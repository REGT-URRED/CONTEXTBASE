import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { writeAtomic } from './fsutil.js';

export const SCALE_TIERS = ['micro', 'small', 'medium', 'large', 'monorepo'];

const IGNORED_DIRS = new Set([
  'node_modules',
  '.git',
  '.svn',
  '.hg',
  'dist',
  'build',
  'out',
  '.next',
  '.nuxt',
  '.turbo',
  '.svelte-kit',
  'coverage',
  '.venv',
  'venv',
  '__pycache__',
  '.pytest_cache',
  '.mypy_cache',
  'target',
  'vendor',
  '.idea',
  '.vscode',
  '.cache',
  '.worktrees',
  'contextbase',
]);

const BINARY_EXTS = new Set([
  '.png', '.jpg', '.jpeg', '.gif', '.ico', '.svg', '.webp', '.bmp', '.tiff',
  '.pdf', '.zip', '.tar', '.gz', '.tgz', '.7z', '.rar',
  '.exe', '.dll', '.so', '.dylib', '.bin', '.iso', '.wasm',
  '.woff', '.woff2', '.ttf', '.eot', '.otf',
  '.mp3', '.mp4', '.wav', '.mov', '.avi', '.flv',
  '.pyc', '.class', '.o', '.obj', '.lock',
]);

const SOURCE_EXTS = new Set([
  '.js', '.mjs', '.cjs', '.jsx', '.ts', '.mts', '.cts', '.tsx',
  '.py', '.go', '.rs', '.java', '.kt', '.cs', '.rb', '.php',
  '.c', '.cpp', '.h', '.hpp', '.swift', '.vue', '.svelte',
  '.sql', '.prisma', '.graphql', '.gql', '.sh', '.ps1',
]);

const DOC_EXTS = new Set(['.md', '.mdx', '.rst', '.txt']);
const CONFIG_NAMES = new Set([
  'package.json', 'tsconfig.json', 'pyproject.toml', 'requirements.txt',
  'cargo.toml', 'go.mod', 'go.work', 'pom.xml', 'build.gradle',
  'dockerfile', 'docker-compose.yml', 'docker-compose.yaml',
  'pnpm-workspace.yaml', 'turbo.json', 'nx.json', 'lerna.json',
  'Makefile', 'makefile', 'netlify.toml', 'vercel.json',
]);

const MAX_READ_BYTES = 220 * 1024;
const DEFAULT_CACHE_TTL_MS = 30000;

function isHomeDir(dir) {
  try {
    const root = path.resolve(dir);
    const home = path.resolve(os.homedir());
    return process.platform === 'win32'
      ? root.toLowerCase() === home.toLowerCase()
      : root === home;
  } catch {
    return false;
  }
}

export function isSecretPath(relPath) {
  const norm = String(relPath || '').replace(/\\/g, '/').toLowerCase();
  const base = path.posix.basename(norm);
  if (base === '.env' || base.startsWith('.env.')) return true;
  if (base === 'credentials.json' || base === 'secrets.json' || base === 'id_rsa' || base === 'id_ed25519') return true;
  if (/\.(key|pem|p12|pfx|jks|keystore)$/i.test(base)) return true;
  return false;
}

function shouldSkipPath(relPath) {
  const norm = String(relPath || '').replace(/\\/g, '/');
  if (!norm || isSecretPath(norm)) return true;
  const parts = norm.split('/');
  for (const part of parts) {
    if (IGNORED_DIRS.has(part)) return true;
  }
  const base = parts[parts.length - 1];
  if (
    base === 'package-lock.json' ||
    base === 'pnpm-lock.yaml' ||
    base === 'yarn.lock' ||
    base === 'Cargo.lock' ||
    base === 'poetry.lock' ||
    base === 'composer.lock'
  ) {
    return true;
  }
  const ext = path.posix.extname(base).toLowerCase();
  if (BINARY_EXTS.has(ext)) return true;
  return false;
}

function isTestFile(relPath) {
  const norm = String(relPath || '').replace(/\\/g, '/').toLowerCase();
  return (
    /(^|\/)(test|tests|__tests__|spec|specs)\//.test(norm) ||
    /\.(test|spec)\.[a-z0-9]+$/.test(norm) ||
    /_test\.(go|py|rb|rs)$/.test(norm) ||
    /^test_.*\.py$/.test(path.posix.basename(norm))
  );
}

/**
 * Clasifica la escala real del repositorio para adaptar el presupuesto de lectura y rigor.
 */
export function classifyScale(fileCount, { workspaces = 0, packages = 0 } = {}) {
  const count = Number(fileCount) || 0;
  if (workspaces >= 2 || packages >= 3 || count >= 1500) return 'monorepo';
  if (count >= 400) return 'large';
  if (count >= 80) return 'medium';
  if (count >= 12) return 'small';
  return 'micro';
}

function detectWorkspaces(root, files) {
  const found = new Set();
  const pkgPath = path.join(root, 'package.json');
  if (fs.existsSync(pkgPath)) {
    try {
      const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
      const ws = Array.isArray(pkg.workspaces)
        ? pkg.workspaces
        : (pkg.workspaces && Array.isArray(pkg.workspaces.packages) ? pkg.workspaces.packages : []);
      for (const pattern of ws) {
        found.add(String(pattern));
      }
    } catch {}
  }

  for (const marker of ['pnpm-workspace.yaml', 'turbo.json', 'nx.json', 'lerna.json', 'go.work']) {
    if (fs.existsSync(path.join(root, marker))) {
      found.add(`marker:${marker}`);
    }
  }

  const cargoPath = path.join(root, 'Cargo.toml');
  if (fs.existsSync(cargoPath)) {
    try {
      const cargo = fs.readFileSync(cargoPath, 'utf8');
      if (/^\s*\[workspace\]/m.test(cargo)) found.add('cargo:workspace');
    } catch {}
  }

  const subManifests = [];
  for (const rel of files) {
    const base = path.posix.basename(rel).toLowerCase();
    if ((base === 'package.json' || base === 'pyproject.toml' || base === 'cargo.toml' || base === 'go.mod') && rel.includes('/')) {
      const dir = path.posix.dirname(rel);
      if (/^(packages|apps|services|libs|modules|crates)\//i.test(dir)) {
        subManifests.push(dir);
      }
    }
  }
  const uniqueSub = Array.from(new Set(subManifests));
  for (const dir of uniqueSub) found.add(dir);

  return {
    list: Array.from(found),
    packagesCount: uniqueSub.length,
    workspaceCount: uniqueSub.length || (found.size >= 2 ? found.size : 0),
  };
}

function listViaGit(root, timeoutMs) {
  try {
    const out = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], {
      cwd: root,
      encoding: 'utf8',
      windowsHide: true,
      timeout: Math.max(400, Math.min(2500, timeoutMs * 4)),
      maxBuffer: 12 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    const raw = out.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
    const files = [];
    for (const rel of raw) {
      const norm = rel.replace(/\\/g, '/');
      if (shouldSkipPath(norm)) continue;
      // Evita incluir archivos eliminados pendientes de commit.
      if (!fs.existsSync(path.join(root, norm))) continue;
      files.push(norm);
    }
    return { ok: true, files };
  } catch {
    return { ok: false, files: [] };
  }
}

function getGitDirtyFiles(root) {
  try {
    const out = execFileSync('git', ['status', '--porcelain'], {
      cwd: root,
      encoding: 'utf8',
      windowsHide: true,
      timeout: 1500,
      maxBuffer: 2 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    const dirty = [];
    for (const line of out.split(/\r?\n/)) {
      if (!line || line.length < 4) continue;
      let file = line.slice(3).trim();
      const arrow = file.lastIndexOf(' -> ');
      if (arrow !== -1) file = file.slice(arrow + 4).trim();
      file = file.replace(/^"(.*)"$/, '$1').replace(/\\/g, '/');
      if (!file || shouldSkipPath(file)) continue;
      if (fs.existsSync(path.join(root, file))) dirty.push(file);
    }
    return Array.from(new Set(dirty));
  } catch {
    return [];
  }
}

function listViaWalk(root, maxFiles, budgetMs) {
  const deadline = budgetMs > 0 && Number.isFinite(budgetMs) ? Date.now() + budgetMs : Infinity;
  const files = [];
  let truncated = false;

  function walk(absDir, relDir) {
    if (files.length >= maxFiles || Date.now() > deadline) {
      truncated = true;
      return;
    }
    let entries;
    try {
      entries = fs.readdirSync(absDir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (files.length >= maxFiles || Date.now() > deadline) {
        truncated = true;
        return;
      }
      const rel = relDir ? `${relDir}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        if (IGNORED_DIRS.has(entry.name)) continue;
        walk(path.join(absDir, entry.name), rel);
      } else if (entry.isFile()) {
        if (shouldSkipPath(rel)) continue;
        files.push(rel);
      }
    }
  }

  walk(root, '');
  return { files, truncated };
}

/**
 * Índice ultrarrápido de una sola pasada con caché de 30s (contextbase/.cache-index.json),
 * soporte `git ls-files` y fallback acotado con presupuesto de tiempo.
 */
export function getFastProjectIndex(projectDir, options = {}) {
  const root = path.resolve(projectDir);
  const force = Boolean(options.force);
  const ttlMs = options.ttlMs !== undefined ? Number(options.ttlMs) : DEFAULT_CACHE_TTL_MS;
  const maxFiles = options.maxFiles || 5000;
  const budgetMs = options.budgetMs !== undefined ? Number(options.budgetMs) : 300;
  const cbDir = path.join(root, 'contextbase');
  const cacheFile = path.join(cbDir, '.cache-index.json');
  const shouldPersist = options.persist !== undefined ? Boolean(options.persist) : fs.existsSync(cbDir);

  if (!force && ttlMs > 0 && fs.existsSync(cacheFile)) {
    try {
      const cached = JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
      if (
        cached &&
        cached.version === 1 &&
        cached.root === root &&
        typeof cached.generatedAtMs === 'number' &&
        Date.now() - cached.generatedAtMs <= ttlMs &&
        Array.isArray(cached.files)
      ) {
        return { ...cached, fromCache: true };
      }
    } catch {}
  }

  const gitResult = listViaGit(root, budgetMs);
  let files = [];
  let truncated = false;
  let method = 'walk';
  const isGit = gitResult.ok;

  if (gitResult.ok) {
    method = 'git';
    if (gitResult.files.length > maxFiles) {
      files = gitResult.files.slice(0, maxFiles);
      truncated = true;
    } else {
      files = gitResult.files;
    }
  } else {
    const walked = listViaWalk(root, maxFiles, budgetMs);
    files = walked.files;
    truncated = walked.truncated;
  }

  files.sort((a, b) => a.localeCompare(b));

  const sourceFiles = [];
  const testFiles = [];
  const docFiles = [];
  const configFiles = [];
  for (const rel of files) {
    const base = path.posix.basename(rel).toLowerCase();
    const ext = path.posix.extname(base).toLowerCase();
    if (isTestFile(rel)) {
      testFiles.push(rel);
    } else if (SOURCE_EXTS.has(ext)) {
      sourceFiles.push(rel);
    } else if (DOC_EXTS.has(ext)) {
      docFiles.push(rel);
    }
    if (CONFIG_NAMES.has(base)) {
      configFiles.push(rel);
    }
  }

  const wsInfo = detectWorkspaces(root, files);
  const scale = classifyScale(files.length, {
    workspaces: wsInfo.workspaceCount,
    packages: wsInfo.packagesCount,
  });
  const dirtyFiles = isGit ? getGitDirtyFiles(root) : [];
  const now = Date.now();

  const index = {
    version: 1,
    root,
    generatedAt: new Date(now).toISOString(),
    generatedAtMs: now,
    method,
    isGit,
    totalFiles: files.length,
    truncated,
    scale,
    workspaces: wsInfo.list,
    dirtyFiles,
    files,
    sourceFiles,
    testFiles,
    docFiles,
    configFiles,
    fromCache: false,
  };

  if (shouldPersist && !isHomeDir(root)) {
    try {
      writeAtomic(cacheFile, JSON.stringify(index, null, 2));
    } catch {}
  }

  return index;
}

function detectEntryPoints(root, files) {
  const entries = new Set();
  const fileSet = new Set(files);

  const pkgPath = path.join(root, 'package.json');
  if (fs.existsSync(pkgPath)) {
    try {
      const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
      const addIfExists = (candidate) => {
        if (!candidate || typeof candidate !== 'string') return;
        const clean = candidate.replace(/^\.\//, '').replace(/\\/g, '/');
        if (fileSet.has(clean) || fs.existsSync(path.join(root, clean))) entries.add(clean);
      };
      addIfExists(pkg.main);
      addIfExists(pkg.module);
      if (typeof pkg.bin === 'string') addIfExists(pkg.bin);
      else if (pkg.bin && typeof pkg.bin === 'object') {
        for (const val of Object.values(pkg.bin)) addIfExists(val);
      }
      if (typeof pkg.exports === 'string') addIfExists(pkg.exports);
    } catch {}
  }

  const commonPatterns = [
    /^index\.(js|mjs|cjs|ts|py|go|php)$/,
    /^(src|app|server)\/(index|main|app|server)\.(js|mjs|cjs|ts|tsx|py|go|rs)$/,
    /^bin\/[^/]+\.(js|mjs|cjs|ts|sh)$/,
    /^(main|app|server|manage|wsgi|asgi)\.py$/,
    /^main\.go$/,
    /^cmd\/[^/]+\/main\.go$/,
    /^src\/lib\.rs$/,
  ];
  for (const rel of files) {
    if (commonPatterns.some((re) => re.test(rel))) entries.add(rel);
  }
  return Array.from(entries).sort();
}

function tokenizeGoal(goal) {
  return String(goal || '')
    .toLowerCase()
    .replace(/[^a-z0-9áéíóúñ/_.-]+/gi, ' ')
    .split(/\s+/)
    .filter((tok) => tok.length >= 3);
}

function resolveRelativeImport(fromRel, spec, fileSet) {
  if (!spec || (!spec.startsWith('.') && !spec.startsWith('/'))) return null;
  const fromDir = path.posix.dirname(fromRel);
  const raw = spec.startsWith('/') ? spec.slice(1) : path.posix.normalize(path.posix.join(fromDir, spec));
  if (fileSet.has(raw)) return raw;
  const exts = ['.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx', '.py', '.json'];
  for (const ext of exts) {
    if (fileSet.has(raw + ext)) return raw + ext;
  }
  for (const ext of ['.js', '.ts', '.tsx', '.jsx', '.mjs']) {
    if (fileSet.has(`${raw}/index${ext}`)) return `${raw}/index${ext}`;
  }
  return null;
}

function extractImportsFromContent(rel, content, fileSet) {
  const resolved = new Set();
  const jsRe = /(?:import\s+(?:[^'"]+?\s+from\s+)?|export\s+[^'"]+?\s+from\s+|require\s*\(\s*|import\s*\(\s*)['"]([^'"]+)['"]/g;
  let m;
  while ((m = jsRe.exec(content)) !== null) {
    const target = resolveRelativeImport(rel, m[1], fileSet);
    if (target && target !== rel) resolved.add(target);
  }
  if (rel.endsWith('.py')) {
    const pyRe = /^\s*from\s+(\.[a-zA-Z0-9_.]*)\s+import\b/gm;
    while ((m = pyRe.exec(content)) !== null) {
      const dots = m[1].match(/^\.+/)?.[0].length || 1;
      const mod = m[1].slice(dots).replace(/\./g, '/');
      const prefix = dots === 1 ? './' : '../'.repeat(dots - 1);
      const target = resolveRelativeImport(rel, `${prefix}${mod}`, fileSet);
      if (target && target !== rel) resolved.add(target);
    }
  }
  return Array.from(resolved);
}

function inspectFileSurfaces(rel, content, surfaces) {
  const lines = content.split(/\r?\n/);

  // Next.js / file-based API routes
  if (/^(app|src\/app)\/.*\/route\.(js|ts|mjs)$/.test(rel) || /^(pages|src\/pages)\/api\/.+\.(js|ts)$/.test(rel)) {
    surfaces.routes.push({ method: 'HANDLER', path: rel, file: rel, line: 1 });
  }

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const lineNo = i + 1;

    // HTTP routes (Express, Fastify, Hono, Koa, Flask, FastAPI, Go, Laravel)
    const jsRoute = line.match(/\b(?:app|router|server|fastify|api)\.(get|post|put|delete|patch|options|all)\s*\(\s*['"`]([^'"`]+)['"`]/i);
    if (jsRoute) {
      surfaces.routes.push({ method: jsRoute[1].toUpperCase(), path: jsRoute[2], file: rel, line: lineNo });
    }
    const pyRoute = line.match(/@(?:app|router|bp)\.(get|post|put|delete|patch|route)\s*\(\s*['"]([^'"]+)['"]/i);
    if (pyRoute) {
      surfaces.routes.push({ method: pyRoute[1].toUpperCase(), path: pyRoute[2], file: rel, line: lineNo });
    }
    const goRoute = line.match(/HandleFunc\s*\(\s*"([^"]+)"/);
    if (goRoute) {
      surfaces.routes.push({ method: 'HANDLE', path: goRoute[1], file: rel, line: lineNo });
    }

    // CLI commands
    const cliMatch =
      line.match(/\.command\s*\(\s*['"`]([a-z0-9:_-]+)['"`]/i) ||
      line.match(/case\s+['"`]([a-z0-9:_-]{2,24})['"`]\s*:/i) ||
      line.match(/\bcmd\s*===\s*['"`]([a-z0-9:_-]{2,24})['"`]/i);
    if (cliMatch && /(cli|bin|cmd|command)/i.test(rel)) {
      surfaces.cliCommands.push({ command: cliMatch[1], file: rel, line: lineNo });
    }

    // Schemas / models / tables
    const sqlTable = line.match(/CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?[`"']?([a-zA-Z0-9_]+)[`"']?/i);
    if (sqlTable) surfaces.schemas.push({ name: sqlTable[1], kind: 'sql-table', file: rel, line: lineNo });
    const zodSchema = line.match(/(?:const|export\s+const)\s+([A-Za-z0-9_]+)\s*=\s*z\.object\s*\(/);
    if (zodSchema) surfaces.schemas.push({ name: zodSchema[1], kind: 'zod', file: rel, line: lineNo });
    const pyModel = line.match(/^\s*class\s+([A-Za-z0-9_]+)\s*\([^)]*(?:BaseModel|Model|Schema)/);
    if (pyModel) surfaces.schemas.push({ name: pyModel[1], kind: 'model', file: rel, line: lineNo });
    const prismaModel = rel.endsWith('.prisma') && line.match(/^\s*model\s+([A-Za-z0-9_]+)\s*\{/);
    if (prismaModel) surfaces.schemas.push({ name: prismaModel[1], kind: 'prisma', file: rel, line: lineNo });

    // Trust boundaries (security / IO / process / network / auth)
    if (/\b(execSync|execFileSync|spawn|spawnSync|child_process)\b/.test(line)) {
      surfaces.trustBoundaries.push({ kind: 'process-exec', file: rel, line: lineNo });
    } else if (/\b(jwt|bcrypt|argon2|authorize|authenticate|verifyToken|session|oauth|passport)\b/i.test(line)) {
      surfaces.trustBoundaries.push({ kind: 'auth', file: rel, line: lineNo });
    } else if (/\b(writeFileSync|writeFile|rmSync|unlinkSync|writeAtomic)\b/.test(line)) {
      surfaces.trustBoundaries.push({ kind: 'fs-write', file: rel, line: lineNo });
    } else if (/\b(fetch\s*\(|axios\.|http\.request|https\.request)\b/.test(line)) {
      surfaces.trustBoundaries.push({ kind: 'network', file: rel, line: lineNo });
    } else if (/\b(eval\s*\(|new\s+Function\s*\(|dangerouslySetInnerHTML|innerHTML\s*=)\b/.test(line)) {
      surfaces.trustBoundaries.push({ kind: 'code-or-dom-sink', file: rel, line: lineNo });
    }
  }
}

function dedupeSurfaces(surfaces) {
  const uniqueBy = (list, keyFn, limit) => {
    const seen = new Set();
    const out = [];
    for (const item of list) {
      const key = keyFn(item);
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(item);
      if (out.length >= limit) break;
    }
    return out;
  };
  return {
    routes: uniqueBy(surfaces.routes, (r) => `${r.method}:${r.path}:${r.file}`, 60),
    cliCommands: uniqueBy(surfaces.cliCommands, (c) => `${c.command}:${c.file}`, 60),
    schemas: uniqueBy(surfaces.schemas, (s) => `${s.kind}:${s.name}:${s.file}`, 60),
    trustBoundaries: uniqueBy(surfaces.trustBoundaries, (t) => `${t.kind}:${t.file}`, 80),
  };
}

/**
 * Introspección local acotada por evidencia (REA):
 * identifica escala, entry points, superficies operativas, hotspots de dependencias
 * y frontera explícita `examined` / `notExamined` para nunca inventar código no leído.
 */
export function introspectProject(projectDir, options = {}) {
  const root = path.resolve(projectDir);
  const budgetMs = options.budgetMs !== undefined ? Number(options.budgetMs) : 450;
  const deadline = budgetMs > 0 && Number.isFinite(budgetMs) ? Date.now() + budgetMs : Infinity;
  const index = getFastProjectIndex(root, {
    force: Boolean(options.force),
    budgetMs: Math.min(250, budgetMs),
    persist: options.persist,
  });

  const fileSet = new Set(index.files);
  const entryPoints = detectEntryPoints(root, index.files);
  const goalTokens = tokenizeGoal(options.goal);

  const scaleCaps = { micro: 20, small: 60, medium: 120, large: 60, monorepo: 60 };
  const maxInspect = options.maxInspectFiles || scaleCaps[index.scale] || 80;
  const isSlicedScale = index.scale === 'large' || index.scale === 'monorepo';

  const explicitFiles = Array.isArray(options.files)
    ? options.files.map((f) => String(f).replace(/\\/g, '/')).filter((f) => fileSet.has(f) && !isSecretPath(f))
    : [];

  // Orden de prioridad para inspeccionar siempre lo más relevante bajo presupuesto.
  const prioritized = [];
  const added = new Set();
  const enqueue = (rel) => {
    if (!rel || added.has(rel) || isSecretPath(rel) || !fileSet.has(rel)) return;
    added.add(rel);
    prioritized.push(rel);
  };

  for (const rel of explicitFiles) enqueue(rel);
  for (const rel of index.dirtyFiles) enqueue(rel);
  for (const rel of entryPoints) enqueue(rel);

  if (goalTokens.length > 0) {
    const scored = index.sourceFiles
      .map((rel) => {
        const lower = rel.toLowerCase();
        const hits = goalTokens.reduce((acc, tok) => acc + (lower.includes(tok) ? 1 : 0), 0);
        return { rel, hits };
      })
      .filter((item) => item.hits > 0)
      .sort((a, b) => b.hits - a.hits || a.rel.localeCompare(b.rel));
    for (const item of scored) enqueue(item.rel);
  }

  for (const rel of index.sourceFiles) enqueue(rel);

  const inspectedPool = prioritized.slice(0, maxInspect);
  const examined = [];
  const imports = {};
  const importedBy = {};
  const rawSurfaces = { routes: [], cliCommands: [], schemas: [], trustBoundaries: [] };

  // Si package.json declara binarios, se registran como superficie CLI sin depender de regex.
  const pkgPath = path.join(root, 'package.json');
  if (fs.existsSync(pkgPath)) {
    try {
      const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
      if (typeof pkg.bin === 'string') {
        rawSurfaces.cliCommands.push({ command: pkg.name || 'cli', file: pkg.bin.replace(/^\.\//, ''), line: 1 });
      } else if (pkg.bin && typeof pkg.bin === 'object') {
        for (const [cmdName, target] of Object.entries(pkg.bin)) {
          rawSurfaces.cliCommands.push({ command: cmdName, file: String(target).replace(/^\.\//, ''), line: 1 });
        }
      }
    } catch {}
  }

  for (const rel of inspectedPool) {
    if (Date.now() > deadline && examined.length >= Math.min(10, inspectedPool.length)) break;
    const abs = path.join(root, rel);
    let stat;
    try {
      stat = fs.statSync(abs);
    } catch {
      continue;
    }
    if (!stat.isFile() || stat.size > MAX_READ_BYTES) continue;
    let content = '';
    try {
      content = fs.readFileSync(abs, 'utf8');
    } catch {
      continue;
    }
    examined.push(rel);
    const deps = extractImportsFromContent(rel, content, fileSet);
    if (deps.length > 0) {
      imports[rel] = deps;
      for (const dep of deps) {
        if (!importedBy[dep]) importedBy[dep] = [];
        importedBy[dep].push(rel);
      }
    }
    inspectFileSurfaces(rel, content, rawSurfaces);
  }

  const surfaces = dedupeSurfaces(rawSurfaces);
  const surfaceCounts = new Map();
  for (const group of Object.values(surfaces)) {
    for (const item of group) {
      if (item && item.file) surfaceCounts.set(item.file, (surfaceCounts.get(item.file) || 0) + 1);
    }
  }

  const hotspotKeys = new Set([...Object.keys(importedBy), ...surfaceCounts.keys(), ...entryPoints]);
  const hotspots = Array.from(hotspotKeys)
    .map((file) => {
      const importedByCount = (importedBy[file] || []).length;
      const importsCount = (imports[file] || []).length;
      const surfaceHits = surfaceCounts.get(file) || 0;
      const isEntry = entryPoints.includes(file) ? 1 : 0;
      const score = importedByCount * 3 + surfaceHits * 2 + isEntry * 2 + Math.min(importsCount, 5);
      return { file, importedByCount, importsCount, surfaceHits, score };
    })
    .filter((h) => h.score > 0)
    .sort((a, b) => b.score - a.score || a.file.localeCompare(b.file))
    .slice(0, 15);

  const examinedSet = new Set(examined);
  const allNotExamined = index.sourceFiles.filter((rel) => !examinedSet.has(rel));
  const scopeMode = isSlicedScale || allNotExamined.length > 0 ? 'sliced' : 'full';
  const boundaryNote =
    allNotExamined.length === 0
      ? 'Todos los archivos fuente detectados fueron inspeccionados dentro del presupuesto.'
      : `Alcance acotado (${index.scale}): se inspeccionaron ${examined.length} archivo(s) prioritarios; ${allNotExamined.length} archivo(s) fuente quedan en notExamined y no deben asumirse sin lectura explícita.`;

  const report = {
    version: 1,
    generatedAt: new Date().toISOString(),
    root,
    scale: index.scale,
    isGit: index.isGit,
    totalFiles: index.totalFiles,
    sourceFileCount: index.sourceFiles.length,
    testFileCount: index.testFiles.length,
    docFileCount: index.docFiles.length,
    truncated: index.truncated,
    workspaces: index.workspaces,
    dirtyFiles: index.dirtyFiles,
    entryPoints,
    surfaces,
    dependencyGraph: { imports, importedBy },
    hotspots,
    boundaries: {
      scopeMode,
      examinedCount: examined.length,
      notExaminedCount: allNotExamined.length,
      examined,
      notExamined: allNotExamined.slice(0, 80),
      note: boundaryNote,
    },
  };

  if (options.persist && !isHomeDir(root)) {
    try {
      writeAtomic(path.join(root, 'contextbase', 'introspect.json'), JSON.stringify(report, null, 2));
    } catch {}
  }

  return report;
}

/**
 * Encuentra módulos que importan un archivo o referencian un símbolo dentro del alcance examinado.
 */
export function callersOf(projectDir, target, options = {}) {
  const root = path.resolve(projectDir);
  const query = String(target || '').trim().replace(/\\/g, '/');
  if (!query) {
    return {
      target: '',
      directImporters: [],
      symbolReferences: [],
      examinedCount: 0,
      notExaminedCount: 0,
    };
  }
  const report = options.introspection || introspectProject(root, { budgetMs: options.budgetMs || 450 });
  const importedBy = (report.dependencyGraph && report.dependencyGraph.importedBy) || {};
  const directImporters = Array.isArray(importedBy[query]) ? [...importedBy[query]] : [];

  // También busca por sufijo de archivo si se pasó solo el basename (p. ej. "fsutil.js")
  if (directImporters.length === 0 && !query.includes('/')) {
    for (const [depFile, callers] of Object.entries(importedBy)) {
      if (path.posix.basename(depFile) === query || path.posix.basename(depFile, path.posix.extname(depFile)) === query) {
        for (const c of callers) {
          if (!directImporters.includes(c)) directImporters.push(c);
        }
      }
    }
  }

  const symbolName = query.includes('/')
    ? path.posix.basename(query, path.posix.extname(query))
    : query;
  const escaped = symbolName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const symRe = escaped.length >= 2 ? new RegExp(`\\b${escaped}\\b`) : null;
  const symbolReferences = [];

  if (symRe) {
    for (const rel of report.boundaries.examined) {
      if (rel === query) continue;
      try {
        const content = fs.readFileSync(path.join(root, rel), 'utf8');
        const lines = content.split(/\r?\n/);
        for (let i = 0; i < lines.length; i += 1) {
          if (symRe.test(lines[i])) {
            symbolReferences.push({ file: rel, line: i + 1 });
            break;
          }
        }
      } catch {}
      if (symbolReferences.length >= 40) break;
    }
  }

  return {
    target: query,
    directImporters: directImporters.sort(),
    symbolReferences,
    examinedCount: report.boundaries.examinedCount,
    notExaminedCount: report.boundaries.notExaminedCount,
  };
}

/**
 * Lee el último informe de introspección persistido sin re-escanear disco.
 */
export function readCachedIntrospection(projectDir) {
  const file = path.join(path.resolve(projectDir), 'contextbase', 'introspect.json');
  try {
    if (!fs.existsSync(file)) return null;
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

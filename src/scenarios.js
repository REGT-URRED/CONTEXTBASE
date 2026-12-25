import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { writeAtomic } from './fsutil.js';
import { introspectProject, callersOf, isSecretPath } from './introspect.js';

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

function readTopPendingTask(root) {
  const file = path.join(root, 'contextbase', 'tasklist.md');
  try {
    if (!fs.existsSync(file)) return null;
    const text = fs.readFileSync(file, 'utf8');
    for (const line of text.split(/\r?\n/)) {
      const m = line.match(/^- \[ \]\s+(.+)$/);
      if (m && m[1].trim()) return m[1].trim();
    }
  } catch {}
  return null;
}

function detectRuntimeEvidence(root) {
  const evidence = { ecosystem: 'generic', packageManager: null, testCommand: null };
  const pkgPath = path.join(root, 'package.json');
  if (fs.existsSync(pkgPath)) {
    evidence.ecosystem = 'node';
    evidence.packageManager = fs.existsSync(path.join(root, 'pnpm-lock.yaml'))
      ? 'pnpm'
      : fs.existsSync(path.join(root, 'yarn.lock'))
        ? 'yarn'
        : fs.existsSync(path.join(root, 'bun.lockb'))
          ? 'bun'
          : 'npm';
    try {
      const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
      if (pkg.scripts && pkg.scripts.test && !/no test specified/i.test(pkg.scripts.test)) {
        evidence.testCommand = `${evidence.packageManager} test`;
      }
    } catch {}
    return evidence;
  }
  if (fs.existsSync(path.join(root, 'pyproject.toml')) || fs.existsSync(path.join(root, 'requirements.txt'))) {
    evidence.ecosystem = 'python';
    evidence.testCommand = 'pytest';
    return evidence;
  }
  if (fs.existsSync(path.join(root, 'go.mod'))) {
    evidence.ecosystem = 'go';
    evidence.testCommand = 'go test ./...';
    return evidence;
  }
  if (fs.existsSync(path.join(root, 'Cargo.toml'))) {
    evidence.ecosystem = 'rust';
    evidence.testCommand = 'cargo test';
    return evidence;
  }
  return evidence;
}

function detectSurfaceCategories(goal, targetFiles, introspection) {
  const categories = new Set();
  const text = `${goal || ''} ${(targetFiles || []).join(' ')}`.toLowerCase();
  const targetSet = new Set(targetFiles || []);
  const s = (introspection && introspection.surfaces) || { routes: [], cliCommands: [], schemas: [], trustBoundaries: [] };

  const filterOrAll = (items) => {
    if (!Array.isArray(items) || items.length === 0) return [];
    if (targetSet.size === 0) return items;
    const hit = items.filter((item) => item && targetSet.has(item.file));
    return hit.length > 0 ? hit : items;
  };

  const routes = filterOrAll(s.routes);
  const cliCommands = filterOrAll(s.cliCommands);
  const schemas = filterOrAll(s.schemas);
  const trust = filterOrAll(s.trustBoundaries);

  if (routes.length > 0 || /\b(api|route|endpoint|http|rest|graphql|controller|webhook|server)\b/.test(text)) {
    categories.add('api');
  }
  if (cliCommands.length > 0 || /\b(cli|comando|command|flag|terminal|bin\/|exit code)\b/.test(text)) {
    categories.add('cli');
  }
  if (schemas.length > 0 || trust.some((t) => t.kind === 'fs-write') || /\b(db|sql|schema|migra|archivo|file|json|persist|storage|cache|lock)\b/.test(text)) {
    categories.add('persistence');
  }
  if (trust.some((t) => t.kind === 'process-exec') || /\b(spawn|exec|child_process|subproceso|shell|git)\b/.test(text)) {
    categories.add('process');
  }
  if (trust.some((t) => t.kind === 'network') || /\b(fetch|axios|request|webhook|remoto|red|network|timeout)\b/.test(text)) {
    categories.add('network');
  }
  if (trust.some((t) => t.kind === 'auth' || t.kind === 'code-or-dom-sink') || /\b(auth|login|jwt|token|permiso|secret|security|seguridad|xss|sql|sanitize)\b/.test(text)) {
    categories.add('security');
  }
  if (categories.size === 0) {
    categories.add('core');
  }

  return {
    list: Array.from(categories),
    matchedRoutes: routes.slice(0, 6),
    matchedCli: cliCommands.slice(0, 6),
    matchedSchemas: schemas.slice(0, 6),
    matchedTrust: trust.slice(0, 8),
  };
}

function buildScenariosForCategories(surfaceInfo, targetFiles, impactedCallers) {
  const happyPaths = [];
  const unhappyPaths = [];
  let seqH = 0;
  let seqU = 0;
  const addHappy = (surface, title, expectation, verificationHint, priority = 'high') => {
    seqH += 1;
    happyPaths.push({ id: `HP-${seqH}`, surface, title, expectation, verificationHint, priority });
  };
  const addUnhappy = (surface, title, expectation, verificationHint, priority = 'high') => {
    seqU += 1;
    unhappyPaths.push({ id: `UP-${seqU}`, surface, title, expectation, verificationHint, priority });
  };

  for (const cat of surfaceInfo.list) {
    if (cat === 'api') {
      const sample = surfaceInfo.matchedRoutes[0]
        ? `${surfaceInfo.matchedRoutes[0].method} ${surfaceInfo.matchedRoutes[0].path}`
        : 'endpoint afectado';
      addHappy('api', `Flujo nominal en ${sample}`, 'Solicitud válida retorna 2xx con contrato y tipos consistentes.', 'Prueba de integración con payload válido y verificación de respuesta.');
      addUnhappy('api', `Payload vacío o malformado en ${sample}`, 'Rechaza con 400/422 y mensaje accionable sin excepción no capturada.', 'Enviar body vacío, campos faltantes y tipos inválidos.', 'critical');
      addUnhappy('api', `Recurso ausente o error interno en ${sample}`, 'Retorna 404/5xx controlado sin filtrar stacktraces ni secretos.', 'Probar ID inexistente y fallo simulado de dependencia.', 'high');
    } else if (cat === 'cli') {
      const sample = surfaceInfo.matchedCli[0] ? surfaceInfo.matchedCli[0].command : 'comando CLI';
      addHappy('cli', `Ejecución válida de ${sample}`, 'Produce salida esperada (y JSON parseable con --json) con exit code 0.', 'Invocar CLI en directorio aislado y comprobar stdout + exit 0.');
      addUnhappy('cli', `Argumentos faltantes o bandera inválida en ${sample}`, 'Retorna exit code 2 y mensaje claro por stderr sin contaminar stdout.', 'Invocar sin argumentos requeridos o con subcomando inválido.', 'critical');
      addUnhappy('cli', `Ruta inexistente o archivo corrupto en ${sample}`, 'Retorna exit code 1 con error estructurado y sin crear archivos parciales.', 'Ejecutar contra ruta inexistente o JSON corrupto.', 'high');
    } else if (cat === 'persistence') {
      addHappy('persistence', 'Lectura y escritura atómica de datos válidos', 'Persiste sin corrupción y mantiene idempotencia al repetir la operación.', 'Escribir, releer y verificar igualdad estructural.');
      addUnhappy('persistence', 'Archivo ausente, truncado o JSON corrupto', 'Recupera de forma controlada o informa error claro sin crash.', 'Probar con archivo vacío, corrupto y directorio inexistente.', 'critical');
      addUnhappy('persistence', 'Path traversal, secretos o concurrencia', 'Bloquea rutas fuera de raíz (`..`), ignora `.env`/`*.key` y evita carreras.', 'Probar `../escape`, archivo secreto y escrituras seguidas.', 'critical');
    } else if (cat === 'process') {
      addHappy('process', 'Subproceso ejecutado con argumentos seguros', 'Usa array de argumentos sin shell, `windowsHide: true` y salida limpia.', 'Verificar ejecución exitosa y captura determinista.');
      addUnhappy('process', 'Binario ausente (ENOENT), exit != 0 o timeout', 'Maneja evento error/timeout sin dejar procesos zombis ni colgar el flujo.', 'Simular comando inexistente y salida con código distinto de 0.', 'critical');
    } else if (cat === 'network') {
      addHappy('network', 'Llamada remota 2xx con contrato válido', 'Procesa la respuesta y respeta reintentos/límites.', 'Mockear respuesta 200 con payload esperado.');
      addUnhappy('network', 'Timeout, caída de red o HTTP 429/5xx', 'Corta por timeout (AbortSignal), valida `res.ok` y degrada limpiamente.', 'Simular rechazo de red, 500 y cuerpo no-JSON.', 'critical');
    } else if (cat === 'security') {
      addHappy('security', 'Acceso autorizado dentro del ámbito mínimo', 'Valida identidad/permisos y permite solo la operación autorizada.', 'Probar credencial/rol válido sobre recurso permitido.');
      addUnhappy('security', 'Credencial ausente, expirada o manipulada (fail-closed)', 'Deniega acceso (401/403) sin fuga de secretos ni ejecución insegura.', 'Probar sin token, token inválido e intento de inyección.', 'critical');
    } else {
      addHappy('core', 'Camino principal con entradas válidas', 'Cumple el objetivo con código mínimo y resultado determinista.', 'Prueba unitaria del caso nominal.');
      addUnhappy('core', 'Entradas límite o nulas (null, vacío, tipos inesperados)', 'Valida fronteras y falla o degrada con error claro.', 'Prueba negativa con valores vacíos, nulos y fuera de rango.', 'high');
      addUnhappy('core', 'Estado parcial o fallo en dependencia', 'No deja efectos secundarios corruptos ni excepciones silenciosas.', 'Simular error intermedio y verificar limpieza de estado.', 'high');
    }
  }

  if (impactedCallers.length > 0) {
    addUnhappy(
      'regression',
      `Regresión en llamadores impactados (${impactedCallers.slice(0, 3).join(', ')})`,
      'Los módulos que importan los archivos modificados conservan compatibilidad de contrato.',
      `Ejecutar pruebas sobre los llamadores: ${impactedCallers.slice(0, 5).join(', ')}.`,
      'high'
    );
  }

  if (targetFiles.length > 0 && unhappyPaths.length < 2) {
    addUnhappy(
      'core',
      'Entradas vacías o malformadas en el módulo afectado',
      'Rechaza o maneja entradas inválidas sin lanzar excepciones no controladas.',
      'Agregar caso negativo en la suite de pruebas.',
      'high'
    );
  }

  return { happyPaths, unhappyPaths };
}

/**
 * Deduce automáticamente decisiones técnicas, Happy Paths y Unhappy Paths
 * a partir de la introspección local del proyecto sin pedir intervención humana.
 */
export function deduceScenarios(projectDir, options = {}) {
  const root = path.resolve(projectDir);
  const introspection = options.introspection || introspectProject(root, {
    goal: options.goal || '',
    files: options.files || null,
    persist: false,
  });

  const explicitFiles = Array.isArray(options.files)
    ? options.files.map((f) => String(f).replace(/\\/g, '/')).filter((f) => f && !isSecretPath(f))
    : [];
  const includeDiff = options.includeDiff !== false;
  const targetFiles = explicitFiles.length > 0
    ? explicitFiles
    : (includeDiff && introspection.dirtyFiles.length > 0
      ? introspection.dirtyFiles
      : introspection.entryPoints.slice(0, 5));

  let effectiveGoal = String(options.goal || '').trim();
  let goalSource = 'explicit';
  if (!effectiveGoal) {
    const topTask = readTopPendingTask(root);
    if (topTask) {
      effectiveGoal = topTask;
      goalSource = 'tasklist';
    } else if (introspection.dirtyFiles.length > 0) {
      effectiveGoal = `Validar y completar cambios en ${introspection.dirtyFiles.slice(0, 4).join(', ')}`;
      goalSource = 'dirty-files';
    } else {
      effectiveGoal = `Operación autónoma sobre ${path.basename(root)} (${introspection.scale})`;
      goalSource = 'inferred';
    }
  }

  const callerSet = new Set();
  for (const file of targetFiles.slice(0, 5)) {
    const info = callersOf(root, file, { introspection });
    for (const c of info.directImporters) callerSet.add(c);
  }
  const impactedCallers = Array.from(callerSet).filter((c) => !targetFiles.includes(c)).sort();

  const runtime = detectRuntimeEvidence(root);
  const surfaceInfo = detectSurfaceCategories(effectiveGoal, targetFiles, introspection);
  const { happyPaths, unhappyPaths } = buildScenariosForCategories(surfaceInfo, targetFiles, impactedCallers);

  const autoDecisions = [
    {
      topic: 'escala',
      decision: `Repositorio clasificado como ${introspection.scale} (${introspection.totalFiles} archivos, alcance ${introspection.boundaries.scopeMode}).`,
      evidence: `${introspection.boundaries.examinedCount} inspeccionado(s), ${introspection.boundaries.notExaminedCount} en notExamined.`,
    },
    {
      topic: 'verificacion',
      decision: runtime.testCommand
        ? `Ejecutar pruebas con \`${runtime.testCommand}\` cubriendo Happy y Unhappy Paths.`
        : `Ecosistema ${runtime.ecosystem}: agregar o ejecutar smoke test directo que cubra Happy y Unhappy Paths.`,
      evidence: runtime.packageManager ? `Gestor detectado: ${runtime.packageManager}.` : 'Sin manifiesto de scripts de prueba.',
    },
  ];
  if (surfaceInfo.matchedTrust.length > 0) {
    const kinds = Array.from(new Set(surfaceInfo.matchedTrust.map((t) => t.kind))).join(', ');
    autoDecisions.push({
      topic: 'fronteras-seguridad',
      decision: `Aplicar validación estricta en fronteras detectadas (${kinds}): fail-closed, timeouts y cero lectura de secretos.`,
      evidence: surfaceInfo.matchedTrust.slice(0, 3).map((t) => `${t.file}:${t.line}`).join(', '),
    });
  }
  if (impactedCallers.length > 0) {
    autoDecisions.push({
      topic: 'impacto',
      decision: `Preservar contratos hacia ${impactedCallers.length} llamador(es) directo(s).`,
      evidence: impactedCallers.slice(0, 4).join(', '),
    });
  }

  const report = {
    version: 1,
    generatedAt: new Date().toISOString(),
    root,
    scale: introspection.scale,
    goal: effectiveGoal,
    goalSource,
    targetFiles,
    impactedCallers,
    autoDecisions,
    surfaces: surfaceInfo.list,
    happyPaths,
    unhappyPaths,
    boundaries: {
      scopeMode: introspection.boundaries.scopeMode,
      examinedCount: introspection.boundaries.examinedCount,
      notExaminedCount: introspection.boundaries.notExaminedCount,
    },
  };

  if (options.persist && !isHomeDir(root)) {
    try {
      writeAtomic(path.join(root, 'contextbase', 'scenarios', 'latest.json'), JSON.stringify(report, null, 2));
    } catch {}
  }

  return report;
}

function getDiffFiles(root, base) {
  const out = new Set();
  const runGit = (args) => {
    try {
      const text = execFileSync('git', args, {
        cwd: root,
        encoding: 'utf8',
        windowsHide: true,
        timeout: 2000,
        stdio: ['ignore', 'pipe', 'ignore'],
      });
      for (const line of text.split(/\r?\n/)) {
        const clean = line.trim().replace(/\\/g, '/');
        if (clean && !isSecretPath(clean) && fs.existsSync(path.join(root, clean))) out.add(clean);
      }
    } catch {}
  };
  if (base) {
    runGit(['diff', '--name-only', `${base}...HEAD`]);
  }
  runGit(['diff', '--name-only']);
  runGit(['diff', '--cached', '--name-only']);
  return Array.from(out);
}

function isTestPath(rel) {
  const norm = String(rel || '').replace(/\\/g, '/').toLowerCase();
  return (
    /(^|\/)(test|tests|__tests__|spec|specs)\//.test(norm) ||
    /\.(test|spec)\.[a-z0-9]+$/.test(norm) ||
    /_test\.(go|py|rb|rs)$/.test(norm) ||
    /^test_.*\.py$/.test(path.posix.basename(norm))
  );
}

function isCodePath(rel) {
  return /\.(js|mjs|cjs|jsx|ts|tsx|py|go|rs|java|rb|php|cs)$/i.test(String(rel || ''));
}

function isInsideTryWindow(lines, lineIdx, matchCol = 0) {
  const start = Math.max(0, lineIdx - 18);
  let tryDepth = 0;
  for (let i = start; i <= lineIdx; i += 1) {
    const l = i === lineIdx && matchCol > 0 ? lines[i].slice(0, matchCol) : lines[i];
    if (/\btry\s*\{/.test(l)) tryDepth += 1;
    if (/\}\s*catch\b/.test(l) && tryDepth > 0) tryDepth -= 1;
  }
  return tryDepth > 0;
}

function scanSourceRisks(root, rel) {
  const risks = [];
  const abs = path.join(root, rel);
  let content = '';
  try {
    const stat = fs.statSync(abs);
    if (!stat.isFile() || stat.size > 250 * 1024) return risks;
    content = fs.readFileSync(abs, 'utf8');
  } catch {
    return risks;
  }

  const lines = content.split(/\r?\n/);
  const hasSpawnErrorHandler = /\.on\s*\(\s*['"]error['"]|\.once\s*\(\s*['"]error['"]/.test(content);

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('//') || trimmed.startsWith('*') || trimmed.startsWith('#')) continue;
    // Ignora definiciones de patrones regex o literales de ejemplo en comentarios/strings.
    if (/^\s*(?:const|let|var)?\s*[A-Za-z0-9_]+\s*=\s*\//.test(line) || /\bnew\s+RegExp\s*\(/.test(line)) continue;

    // 1. spawn(...) sin manejador .on('error')
    if (/\bspawn\s*\(/.test(line) && !/\bspawnSync\b/.test(line) && !hasSpawnErrorHandler) {
      risks.push({
        id: 'spawn-no-error-handler',
        severity: 'high',
        file: rel,
        line: i + 1,
        detail: 'Llamada a `spawn()` sin manejador `.on("error")`: un binario ausente (ENOENT) derriba el proceso.',
        remediation: 'Adjuntar `child.on("error", ...)` para manejar fallos de arranque de forma segura.',
      });
    }

    // 2. shell: true en ejecucion de procesos
    if (/\bshell\s*:\s*true\b/.test(line) && /(spawn|execFile|exec|child_process)/i.test(lines.slice(Math.max(0, i - 6), i + 3).join('\n'))) {
      risks.push({
        id: 'shell-true-exec',
        severity: 'critical',
        file: rel,
        line: i + 1,
        detail: 'Ejecución de subproceso con `shell: true`: riesgo de inyección de comandos y advertencia DEP0190.',
        remediation: 'Usar `execFileSync`/`spawn` con arreglo de argumentos y `shell: false`.',
      });
    }

    // 3. JSON.parse(fs.readFileSync(...)) fuera de try/catch
    const jsonParseMatch = line.match(/\bJSON\.parse\s*\(\s*(?:fs\.)?readFileSync\s*\(/);
    if (jsonParseMatch && !isInsideTryWindow(lines, i, jsonParseMatch.index || 0)) {
      risks.push({
        id: 'raw-json-parse-read',
        severity: 'high',
        file: rel,
        line: i + 1,
        detail: '`JSON.parse(readFileSync(...))` fuera de `try/catch`: un archivo ausente o corrupto rompe el flujo.',
        remediation: 'Envolver lectura y parseo en `try/catch` con fallback o error controlado.',
      });
    }

    // 4. eval() o new Function() directo
    if (/(?:^|[^\w.$])(?:eval\s*\(|new\s+Function\s*\()/.test(line) && !/['"`][^'"`]*(?:eval|Function)[^'"`]*['"`]/.test(line)) {
      risks.push({
        id: 'unsafe-eval-sink',
        severity: 'critical',
        file: rel,
        line: i + 1,
        detail: 'Uso de `eval()` o `new Function()`: superficie crítica de inyección de código.',
        remediation: 'Reemplazar por parseo declarativo o tabla de despacho fija.',
      });
    }
  }

  return risks;
}

const HAPPY_TEST_RE = /\b(assert\.(equal|strictEqual|deepEqual|deepStrictEqual|ok|match)|expect\s*\(|test\s*\(|it\s*\(|def\s+test_|func\s+Test)/;
const UNHAPPY_TEST_RE = /\b(assert\.(throws|rejects|notEqual|notStrictEqual)|toThrow|rejects|invalid|invalido|inválido|error|fail|falla|missing|ausente|inexist|corrupt|malform|empty|vacio|vacío|null|undefined|traversal|timeout|ENOENT|400|401|403|404|500|unhappy|edge|rechaza|bloquea|exit\s*code|status\s*!==\s*0|code\s*!==\s*0)\b/i;

/**
 * Audita riesgos de Unhappy Path en el código modificado/objetivo y verifica si
 * las pruebas cubren tanto Happy Path como Unhappy Path.
 */
export function verifyScenarioCoverage(projectDir, options = {}) {
  const root = path.resolve(projectDir);
  const introspection = options.introspection || introspectProject(root, {
    goal: options.goal || '',
    files: options.files || null,
    persist: false,
  });

  const explicitFiles = Array.isArray(options.files)
    ? options.files.map((f) => String(f).replace(/\\/g, '/')).filter((f) => f && !isSecretPath(f))
    : [];

  let candidateFiles = explicitFiles;
  if (candidateFiles.length === 0) {
    const diffFiles = getDiffFiles(root, options.base);
    candidateFiles = diffFiles.length > 0
      ? diffFiles
      : (introspection.dirtyFiles.length > 0 ? introspection.dirtyFiles : introspection.boundaries.examined.slice(0, 25));
  }

  const targetSourceFiles = candidateFiles.filter((f) => isCodePath(f) && !isTestPath(f));
  const risks = [];
  for (const rel of targetSourceFiles) {
    risks.push(...scanSourceRisks(root, rel));
  }

  // Seleccionar pruebas relevantes (del diff, del mismo nombre base, o de la suite general)
  const allTestFiles = [];
  const testDirWalk = (dirRel) => {
    const abs = path.join(root, dirRel);
    if (!fs.existsSync(abs)) return;
    try {
      for (const entry of fs.readdirSync(abs, { withFileTypes: true })) {
        const rel = dirRel ? `${dirRel}/${entry.name}` : entry.name;
        if (entry.isDirectory()) {
          if (entry.name === 'node_modules' || entry.name === '.git' || entry.name === 'contextbase') continue;
          testDirWalk(rel);
        } else if (entry.isFile() && isTestPath(rel)) {
          allTestFiles.push(rel);
        }
      }
    } catch {}
  };
  testDirWalk('');

  const explicitTests = candidateFiles.filter((f) => isTestPath(f));
  const sourceBasenames = targetSourceFiles.map((f) => path.posix.basename(f, path.posix.extname(f)).toLowerCase());
  const matchingTests = allTestFiles.filter((t) => {
    const lower = t.toLowerCase();
    return sourceBasenames.some((base) => base.length >= 2 && lower.includes(base));
  });
  const inspectedTestFiles = Array.from(new Set([
    ...explicitTests,
    ...matchingTests,
    ...(explicitTests.length === 0 && matchingTests.length === 0 ? allTestFiles.slice(0, 15) : []),
  ])).slice(0, 25);

  let hasHappyTests = false;
  let hasUnhappyTests = false;
  for (const rel of inspectedTestFiles) {
    try {
      const content = fs.readFileSync(path.join(root, rel), 'utf8');
      if (HAPPY_TEST_RE.test(content)) hasHappyTests = true;
      if (UNHAPPY_TEST_RE.test(content)) hasUnhappyTests = true;
      if (hasHappyTests && hasUnhappyTests) break;
    } catch {}
  }

  const hasTests = inspectedTestFiles.length > 0 && (hasHappyTests || hasUnhappyTests);
  const criticalCount = risks.filter((r) => r.severity === 'critical').length;
  const highCount = risks.filter((r) => r.severity === 'high').length;
  const mediumCount = risks.filter((r) => r.severity === 'medium').length;

  const missingCoverage = [];
  if (targetSourceFiles.length > 0 && !hasTests) {
    missingCoverage.push('No se detectaron pruebas asociadas para el código objetivo (cubrir al menos 1 Happy Path y 1 Unhappy Path).');
  } else if (targetSourceFiles.length > 0 && !hasUnhappyTests) {
    missingCoverage.push('Las pruebas detectadas solo cubren flujo nominal; faltan aserciones de Unhappy Path (errores, entradas inválidas o bordes).');
  }
  for (const r of risks) {
    missingCoverage.push(`[${r.severity.toUpperCase()}] ${r.file}:${r.line} - ${r.detail}`);
  }

  let score = 100;
  score -= criticalCount * 30;
  score -= highCount * 20;
  score -= mediumCount * 8;
  if (targetSourceFiles.length > 0 && !hasTests) score -= 25;
  else if (targetSourceFiles.length > 0 && !hasUnhappyTests) score -= 15;
  const readinessScore = Math.max(0, Math.min(100, score));

  let verdict = 'READY';
  if (criticalCount > 0 || highCount > 0) {
    verdict = 'FIX_RISKS';
  } else if (targetSourceFiles.length > 0 && (!hasTests || !hasUnhappyTests)) {
    verdict = 'NEEDS_UNHAPPY_COVERAGE';
  }

  const summary =
    verdict === 'READY'
      ? `Listo (${readinessScore}/100): sin riesgos críticos/altos y con cobertura Happy + Unhappy verificada.`
      : verdict === 'FIX_RISKS'
        ? `Riesgos abiertos (${readinessScore}/100): ${criticalCount} critical, ${highCount} high en código objetivo.`
        : `Falta cobertura Unhappy (${readinessScore}/100): agregar pruebas de errores y casos límite.`;

  return {
    verdict,
    readinessScore,
    targetSourceFiles,
    inspectedTestFiles,
    hasTests,
    hasHappyTests,
    hasUnhappyTests,
    risks,
    missingCoverage,
    summary,
  };
}

/**
 * Lee el último informe de escenarios persistido sin re-escanear disco.
 */
export function readCachedScenarios(projectDir) {
  const file = path.join(path.resolve(projectDir), 'contextbase', 'scenarios', 'latest.json');
  try {
    if (!fs.existsSync(file)) return null;
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * Formato compacto (<= 450 caracteres) para inyectar en el digest de sesión.
 */
export function formatScenariosForDigest(scenarios, coverage = null) {
  if (!scenarios || typeof scenarios !== 'object') return '';
  const lines = [];
  const surfaces = Array.isArray(scenarios.surfaces) && scenarios.surfaces.length
    ? scenarios.surfaces.join(', ')
    : 'core';
  lines.push(`- Superficies: ${surfaces} | Happy: ${(scenarios.happyPaths || []).length} | Unhappy: ${(scenarios.unhappyPaths || []).length}`);
  if (scenarios.happyPaths && scenarios.happyPaths[0]) {
    lines.push(`- Happy clave: ${scenarios.happyPaths[0].title}`);
  }
  const topUnhappy = (scenarios.unhappyPaths || []).slice(0, 2).map((u) => u.title).join('; ');
  if (topUnhappy) {
    lines.push(`- Unhappy clave: ${topUnhappy}`);
  }
  if (coverage && coverage.verdict) {
    lines.push(`- Cobertura: ${coverage.verdict} (${coverage.readinessScore}/100)`);
  }
  const text = lines.join('\n');
  return text.length > 450 ? `${text.slice(0, 447)}...` : text;
}

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { cbError, withLock, writeAtomic } from './fsutil.js';
import { isValidId, requireId, resolveInside } from './sandbox.js';
import { introspectProject, isSecretPath } from './introspect.js';
import { verifyScenarioCoverage } from './scenarios.js';
import { egmUnifiedVerify } from './egm.js';
import * as slop from './slop.js';
import { memorySave } from './memory.js';
import { detectSpecialistNeeds, SPECIALIST_CATALOG, SPECIALISTS_DIR, SPECIALIST_MARKER_PREFIX } from './specialists.js';

export const BLUEPRINT_DIR = path.join('contextbase', 'blueprints');

export const PROJECT_DOMAINS = [
  'web-fullstack',
  'api-backend',
  'microservices-platform',
  'cli-tooling',
  'mobile-app',
  'data-ai-pipeline',
  'systems-library',
  'migration-refactor',
  'general-software',
];

const SPECIALIST_BY_ID = new Map(SPECIALIST_CATALOG.map((item) => [item.id, item]));

const DYNAMIC_CREW_CATALOG = {
  'security-auth': {
    id: 'security-auth',
    name: 'Especialista de Seguridad y Autenticación',
    focus: 'Autenticación, autorización fail-closed, sanitización, secretos y validación de fronteras',
    effects: 'mutating',
    scope: 'Fronteras de confianza, tokens, permisos y protección contra inyección o fuga de secretos.',
    checklist: [
      'Validar entradas y rutas en cada frontera externa (fail-closed).',
      'No leer, registrar ni incrustar secretos (.env, *.key, *.pem, credentials.json).',
      'Cubrir casos negativos: token ausente, inválido, expirado y traversal.',
    ],
  },
  'migration-port': {
    id: 'migration-port',
    name: 'Especialista de Migración y Equivalencia Conductual',
    focus: 'Reescrituras incrementales con línea base grabada y verificación de equivalencia',
    effects: 'mutating',
    scope: 'Contratos de compatibilidad, migraciones paso a paso y comparación contra línea base.',
    checklist: [
      'Grabar casos conductuales antes de reescribir cualquier módulo.',
      'Migrar unidad por unidad conservando compatibilidad hacia atrás.',
      'Confirmar 100% de equivalencia antes de retirar el camino anterior.',
    ],
  },
  'realtime-sync': {
    id: 'realtime-sync',
    name: 'Especialista de Tiempo Real y Concurrencia',
    focus: 'WebSockets, eventos, colas, idempotencia, bloqueos y recuperación ante cortes',
    effects: 'mutating',
    scope: 'Sincronización concurrente, locks atómicos, reconexión y backpressure.',
    checklist: [
      'Garantizar idempotencia ante reintentos y mensajes duplicados.',
      'Proteger escrituras concurrentes con bloqueo o CAS.',
      'Probar desconexiones, timeouts y liberación limpia de recursos.',
    ],
  },
  'ux-a11y': {
    id: 'ux-a11y',
    name: 'Especialista de Experiencia y Accesibilidad',
    focus: 'Semántica HTML, teclado, foco, contraste y estados vacíos o de error',
    effects: 'mutating',
    scope: 'Interacción de usuario, accesibilidad WCAG y claridad de mensajes en pantalla.',
    checklist: [
      'Asegurar navegación completa por teclado y foco visible.',
      'Definir estados de carga, vacío y error con acciones claras.',
      'Verificar etiquetas semánticas, contraste y diseño adaptable.',
    ],
  },
  'docs-release': {
    id: 'docs-release',
    name: 'Especialista de Documentación y Entrega',
    focus: 'Documentación alineada al código, changelogs, empaquetado local y verificación final',
    effects: 'mutating',
    scope: 'Documentos vivos, notas de versión, deriva doc-código y artefactos de entrega.',
    checklist: [
      'Verificar que toda ruta documentada exista en disco (sin deriva).',
      'Mantener prosa directa y verificable sin afirmaciones sin evidencia.',
      'Ejecutar verificación local completa antes de empaquetar o publicar.',
    ],
  },
};

const SUBSYSTEM_PATTERNS = [
  { id: 'frontend', label: 'Frontend / UI', boundary: ['src/web', 'src/ui', 'src/components', 'app', 'pages', 'web', 'frontend', 'client'], match: /\b(frontend|ui|interfaz|react|vue|svelte|web|pagina|dashboard|cliente|css|html|pantalla)\b/i },
  { id: 'api', label: 'API / Backend', boundary: ['src/api', 'src/server', 'src/routes', 'server', 'api', 'backend', 'services'], match: /\b(backend|api|rest|graphql|endpoint|servidor|server|microservicio|controller|auth|autenticacion|webhook)\b/i },
  { id: 'database', label: 'Datos y Persistencia', boundary: ['db', 'prisma', 'migrations', 'schemas', 'src/db', 'src/data', 'sql'], match: /\b(db|database|base de datos|sql|postgres|sqlite|mysql|mongo|prisma|drizzle|schema|migracion|persistencia)\b/i },
  { id: 'mobile', label: 'Aplicación Móvil', boundary: ['mobile', 'android', 'ios', 'app/mobile', 'apps/mobile'], match: /\b(mobile|movil|android|ios|react native|flutter|expo)\b/i },
  { id: 'data', label: 'Datos / IA / Pipelines', boundary: ['pipelines', 'notebooks', 'ml', 'data', 'dbt'], match: /\b(pipeline|etl|analytics|analitica|notebook|modelo|ml|rag|embedding|ia)\b/i },
  { id: 'infra', label: 'Infraestructura / DevOps', boundary: ['infra', 'deploy', 'k8s', 'docker', 'helm', 'scripts'], match: /\b(docker|kubernetes|k8s|deploy|despliegue|infra|terraform|ci|cd|observabilidad)\b/i },
  { id: 'cli', label: 'CLI / Herramientas', boundary: ['bin', 'cmd', 'src/cli', 'commands', 'cli'], match: /\b(cli|comando|terminal|flag|bin\/|herramienta)\b/i },
  { id: 'systems', label: 'Núcleo / Librería', boundary: ['src', 'lib', 'crates', 'pkg'], match: /\b(rust|blood|rattle|wasm|compilador|kernel|nativo|motor|libreria|sdk|core|nucleo)\b/i },
];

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

function slugifyId(input) {
  const clean = String(input || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 42);
  return clean || `obra-${Date.now().toString(36)}`;
}

function blueprintRoot(projectDir) {
  return path.join(path.resolve(projectDir || process.cwd()), BLUEPRINT_DIR);
}

function blueprintDir(projectDir, id, op = 'blueprint') {
  const safeId = requireId(id, op, 'id de obra');
  return resolveInside(blueprintRoot(projectDir), safeId, { op, what: 'id de obra' });
}

function blueprintJsonPath(projectDir, id, op = 'blueprint') {
  return path.join(blueprintDir(projectDir, id, op), 'blueprint.json');
}

function blueprintContractsPath(projectDir, id, op = 'blueprint') {
  return path.join(blueprintDir(projectDir, id, op), 'contracts.json');
}

function activePointerPath(projectDir) {
  return path.join(blueprintRoot(projectDir), 'active.json');
}

function readJsonSafe(file) {
  try {
    if (!fs.existsSync(file)) return null;
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

function resolveBlueprintId(projectDir, explicitId) {
  if (explicitId && String(explicitId).trim()) {
    return requireId(String(explicitId).trim(), 'blueprint.resolveId', 'id de obra');
  }
  const active = readJsonSafe(activePointerPath(projectDir));
  if (active && typeof active.id === 'string' && isValidId(active.id)) return active.id;
  return null;
}

function saveBlueprint(projectDir, blueprint) {
  const dir = blueprintDir(projectDir, blueprint.id, 'blueprint.save');
  fs.mkdirSync(dir, { recursive: true });
  writeAtomic(path.join(dir, 'blueprint.json'), JSON.stringify(blueprint, null, 2) + '\n');
  writeAtomic(path.join(dir, 'PLAN.md'), renderBlueprintMarkdown(blueprint));
}

function updateActivePointer(projectDir, blueprint) {
  const currentPhase = blueprint.phases.find((p) => p.status === 'active') || null;
  writeAtomic(activePointerPath(projectDir), JSON.stringify({
    id: blueprint.id,
    goal: blueprint.goal,
    status: blueprint.status,
    domain: blueprint.domain,
    scale: blueprint.scale,
    currentPhaseId: currentPhase ? currentPhase.id : null,
    updatedAt: blueprint.updatedAt,
  }, null, 2) + '\n');
}

/**
 * Clasifica el dominio del proyecto y sus subsistemas independientes
 * a partir del objetivo humano, la introspección REA y los manifiestos.
 */
export function classifyProjectDomain(projectDir = process.cwd(), goal = '', introspection = null) {
  const root = path.resolve(projectDir || process.cwd());
  const text = String(goal || '').trim();
  const intro = introspection || introspectProject(root, { goal: text, persist: false, budgetMs: 300 });
  const low = text.toLowerCase();

  let detectedSpecialists = [];
  try {
    detectedSpecialists = detectSpecialistNeeds(root).needs.map((n) => n.id);
  } catch {}
  const specSet = new Set(detectedSpecialists);

  const signals = new Set();
  const subsMap = new Map();
  const addSub = (id, label, boundary, reason) => {
    if (!subsMap.has(id)) {
      subsMap.set(id, { id, label, ownershipBoundary: boundary, reasons: [reason] });
    } else if (!subsMap.get(id).reasons.includes(reason)) {
      subsMap.get(id).reasons.push(reason);
    }
  };

  for (const pat of SUBSYSTEM_PATTERNS) {
    if (pat.match.test(text)) {
      addSub(pat.id, pat.label, pat.boundary, `objetivo: "${pat.id}"`);
      signals.add(pat.id);
    }
  }

  // Evidencia real del repositorio
  if (specSet.has('frontend')) { addSub('frontend', 'Frontend / UI', ['src/web', 'src/ui', 'src/components', 'app', 'pages', 'web', 'frontend'], 'manifiesto/archivos UI'); signals.add('frontend'); }
  if (specSet.has('backend')) { addSub('api', 'API / Backend', ['src/api', 'src/server', 'src/routes', 'server', 'api', 'backend'], 'manifiesto/archivos backend'); signals.add('api'); }
  if (specSet.has('database')) { addSub('database', 'Datos y Persistencia', ['db', 'prisma', 'migrations', 'schemas', 'sql'], 'esquema/ORM detectado'); signals.add('database'); }
  if (specSet.has('mobile')) { addSub('mobile', 'Aplicación Móvil', ['mobile', 'android', 'ios'], 'archivos móviles'); signals.add('mobile'); }
  if (specSet.has('data')) { addSub('data', 'Datos / IA / Pipelines', ['pipelines', 'notebooks', 'ml', 'data'], 'archivos de datos'); signals.add('data'); }
  if (specSet.has('devops')) { addSub('infra', 'Infraestructura / DevOps', ['infra', 'deploy', 'k8s', 'docker', 'scripts'], 'archivos de despliegue'); signals.add('infra'); }
  if (specSet.has('cli')) { addSub('cli', 'CLI / Herramientas', ['bin', 'cmd', 'src/cli', 'commands', 'cli'], 'binario/CLI detectado'); signals.add('cli'); }
  if (specSet.has('microservices')) signals.add('microservices');

  // Workspaces de monorepo como subsistemas propios si no hay patrones suficientes
  if (Array.isArray(intro.workspaces)) {
    for (const ws of intro.workspaces.slice(0, 6)) {
      if (ws.startsWith('marker:') || ws.startsWith('cargo:') || ws.includes('*')) continue;
      const wsId = slugifyId(path.posix.basename(ws));
      addSub(wsId, `Módulo ${ws}`, [ws], `workspace: ${ws}`);
    }
  }

  const isMigration = /\b(migra|reescrib|portar|port\b|rewrite|convertir|rust-anything|equivalencia)\b/i.test(low);
  const isSecurity = /\b(seguridad|security|auth|login|jwt|oauth|permiso|sandbox|cifrado|token|rbac)\b/i.test(low);
  const isRealtime = /\b(websocket|realtime|tiempo real|stream|sse|cola|queue|concurren|sync|sincroniz)\b/i.test(low);
  const isDocs = /\b(doc|readme|guia|release|publica|changelog|version)\b/i.test(low);

  let primaryDomain = 'general-software';
  if (isMigration) primaryDomain = 'migration-refactor';
  else if (signals.has('microservices') || (signals.has('api') && signals.has('infra') && intro.scale === 'monorepo')) primaryDomain = 'microservices-platform';
  else if (signals.has('mobile')) primaryDomain = 'mobile-app';
  else if (signals.has('data')) primaryDomain = 'data-ai-pipeline';
  else if (signals.has('frontend') && (signals.has('api') || signals.has('database'))) primaryDomain = 'web-fullstack';
  else if (signals.has('api')) primaryDomain = 'api-backend';
  else if (signals.has('cli')) primaryDomain = 'cli-tooling';
  else if (signals.has('systems')) primaryDomain = 'systems-library';

  const domains = new Set([primaryDomain]);
  if (isMigration) domains.add('migration-refactor');
  if (signals.has('cli')) domains.add('cli-tooling');
  if (signals.has('api')) domains.add('api-backend');
  if (signals.has('frontend') && signals.has('api')) domains.add('web-fullstack');

  const subsystems = Array.from(subsMap.values());
  if (subsystems.length === 0) {
    subsystems.push({
      id: 'core',
      label: 'Núcleo del Proyecto',
      ownershipBoundary: intro.entryPoints.length ? intro.entryPoints.slice(0, 6) : ['src', '.'],
      reasons: ['alcance único por defecto'],
    });
  }

  return {
    domain: primaryDomain,
    domains: Array.from(domains),
    subsystems,
    dynamicNeeds: {
      security: isSecurity,
      migration: isMigration,
      realtime: isRealtime,
      ux: signals.has('frontend') || signals.has('mobile'),
      docs: isDocs,
      testing: true,
    },
    scale: intro.scale,
    isGreenfield: intro.sourceFileCount === 0,
    totalFiles: intro.totalFiles,
    detectedSpecialists,
  };
}

/**
 * Sintetiza la organización jerárquica adaptativa:
 * Dueño(s) -> Directores (arquitecto, ingeniero, guardian-calidad) -> Cuadrilla especialista.
 * En obras multi-subsistema crea múltiples Dueños con fronteras de propiedad disjuntas.
 */
export function synthesizeOrganization(domainInfo = {}, scale = 'small', existingSpecialists = []) {
  const subsystems = Array.isArray(domainInfo.subsystems) && domainInfo.subsystems.length
    ? domainInfo.subsystems
    : [{ id: 'core', label: 'Núcleo del Proyecto', ownershipBoundary: ['src'], reasons: ['defecto'] }];
  const dynamicNeeds = domainInfo.dynamicNeeds || {};
  const existingSet = new Set([
    ...(Array.isArray(existingSpecialists) ? existingSpecialists : []),
    ...(Array.isArray(domainInfo.detectedSpecialists) ? domainInfo.detectedSpecialists : []),
  ]);

  // Propiedad disjunta: cada patrón se asigna a un solo dueño (estilo ownership de blood).
  const claimed = new Set();
  const multiOwner = subsystems.length >= 2;
  const targetSubs = multiOwner ? subsystems.slice(0, 6) : [subsystems[0]];

  const owners = targetSubs.map((sub) => {
    const exclusive = [];
    for (const pattern of sub.ownershipBoundary || []) {
      const key = String(pattern).toLowerCase();
      if (claimed.has(key)) continue;
      claimed.add(key);
      exclusive.push(pattern);
    }
    if (exclusive.length === 0) exclusive.push(`scope:${sub.id}`);
    return {
      id: `owner-${slugifyId(sub.id)}`,
      subsystem: sub.id,
      title: `Dueño de ${sub.label}`,
      mission: `Garantizar construcción ordenada sin mezclar fases dentro de ${sub.label}.`,
      ownershipBoundary: exclusive,
      leads: ['arquitecto', 'ingeniero', 'guardian-calidad'],
    };
  });

  const leads = [
    {
      id: 'arquitecto',
      name: 'Director Arquitecto',
      effects: 'read-only',
      responsibilities: [
        'Inspeccionar el terreno y definir límites de evidencia (examined/notExamined).',
        'Aprobar planos, contratos requires/ensures y fronteras disjuntas antes de construir.',
      ],
    },
    {
      id: 'ingeniero',
      name: 'Director Ingeniero',
      effects: 'mutating',
      responsibilities: [
        'Contratar y coordinar solo la cuadrilla necesaria por fase.',
        'Ejecutar cimientos, estructura e instalaciones en orden estricto sin adelantarse.',
      ],
    },
    {
      id: 'guardian-calidad',
      name: 'Guardián de Calidad y Seguridad',
      effects: 'read-only',
      responsibilities: [
        'Auditar compuertas Happy + Unhappy Path, anti-slop, contratos y deriva doc-código.',
        'Bloquear el avance de fase si falta evidencia o existen riesgos críticos.',
      ],
    },
  ];

  const crewMap = new Map();
  const addCrew = (roleId, hiredBy, activePhases, reason) => {
    if (crewMap.has(roleId)) {
      const existing = crewMap.get(roleId);
      for (const ph of activePhases) {
        if (!existing.activePhases.includes(ph)) existing.activePhases.push(ph);
      }
      return;
    }
    const base = SPECIALIST_BY_ID.get(roleId);
    const dyn = DYNAMIC_CREW_CATALOG[roleId];
    if (!base && !dyn) return;
    const src = base || dyn;
    crewMap.set(roleId, {
      id: src.id,
      name: src.name,
      focus: src.focus,
      effects: dyn ? dyn.effects : 'mutating',
      hiredBy,
      activePhases: [...activePhases],
      reason,
      checklist: [...(src.checklist || [])],
      source: base ? 'catalog' : 'synthesized',
    });
  };

  for (const specId of existingSet) {
    if (specId === 'testing') addCrew('testing', 'guardian-calidad', ['instalaciones', 'acabados', 'verificacion-acabados', 'estructura-instalaciones'], 'pruebas y calidad');
    else addCrew(specId, 'ingeniero', ['cimientos', 'estructura', 'construccion', 'estructura-instalaciones'], 'especialista requerido por el proyecto');
  }

  for (const sub of targetSubs) {
    if (sub.id === 'frontend') addCrew('frontend', 'ingeniero', ['estructura', 'estructura-instalaciones', 'construccion'], 'subsistema UI');
    if (sub.id === 'api') addCrew('backend', 'ingeniero', ['cimientos', 'estructura', 'estructura-instalaciones', 'construccion'], 'subsistema API/Backend');
    if (sub.id === 'database') addCrew('database', 'ingeniero', ['cimientos', 'estructura-instalaciones', 'construccion'], 'subsistema persistencia');
    if (sub.id === 'mobile') addCrew('mobile', 'ingeniero', ['estructura', 'estructura-instalaciones', 'construccion'], 'subsistema móvil');
    if (sub.id === 'data') addCrew('data', 'ingeniero', ['cimientos', 'estructura', 'instalaciones'], 'subsistema datos/IA');
    if (sub.id === 'infra') addCrew('devops', 'ingeniero', ['instalaciones', 'acabados'], 'subsistema infraestructura');
    if (sub.id === 'cli') addCrew('cli', 'ingeniero', ['estructura', 'estructura-instalaciones', 'construccion'], 'subsistema CLI');
  }

  if (dynamicNeeds.security) addCrew('security-auth', 'arquitecto', ['planos', 'cimientos', 'instalaciones'], 'fronteras de seguridad detectadas');
  if (dynamicNeeds.migration) addCrew('migration-port', 'ingeniero', ['planos', 'cimientos', 'instalaciones'], 'migración con equivalencia conductual');
  if (dynamicNeeds.realtime) addCrew('realtime-sync', 'ingeniero', ['cimientos', 'estructura', 'instalaciones'], 'concurrencia/tiempo real detectado');
  if (dynamicNeeds.ux) addCrew('ux-a11y', 'ingeniero', ['estructura', 'acabados'], 'accesibilidad y experiencia de usuario');
  if (dynamicNeeds.docs || scale === 'large' || scale === 'monorepo') addCrew('docs-release', 'guardian-calidad', ['acabados', 'verificacion-acabados'], 'cierre documental y entrega');
  addCrew('testing', 'guardian-calidad', ['instalaciones', 'acabados', 'verificacion-acabados', 'estructura-instalaciones'], 'cobertura obligatoria Happy + Unhappy');

  return {
    topology: owners.length >= 2 ? 'multi-owner-web' : 'single-owner',
    owners,
    leads,
    crew: Array.from(crewMap.values()),
  };
}

function buildPhasesForScale(scale, complexity, isGreenfield, crewIds) {
  const crewList = crewIds.filter((id) => id !== 'testing' && id !== 'docs-release');
  const buildCrew = crewList.length ? crewList : ['ingeniero'];

  if (scale === 'micro' && complexity === 'trivial' && !isGreenfield) {
    return [
      {
        order: 0,
        id: 'terreno',
        title: 'Terreno y Evidencia',
        leadRole: 'arquitecto',
        assignedRoles: ['arquitecto'],
        effects: 'read-only',
        requires: ['Objetivo definido'],
        ensures: ['Archivos afectados leídos (examined/notExamined)', 'Escenarios Happy + Unhappy deducidos'],
        invariants: ['No modificar código durante el reconocimiento'],
        forbiddenActions: ['Editar código de construcción', 'Saltar a verificacion-acabados'],
      },
      {
        order: 1,
        id: 'construccion',
        title: 'Construcción Mínima',
        leadRole: 'ingeniero',
        assignedRoles: [...buildCrew],
        effects: 'mutating',
        requires: ['Fase terreno aprobada'],
        ensures: ['Cambio mínimo completo siguiendo la escalera Lean', 'Fronteras y errores preservados'],
        invariants: ['Un solo cambio coherente sin alcance extra'],
        forbiddenActions: ['Declarar terminado antes de verificar', 'Omitir manejo de errores'],
      },
      {
        order: 2,
        id: 'verificacion-acabados',
        title: 'Verificación y Acabados',
        leadRole: 'guardian-calidad',
        assignedRoles: ['guardian-calidad', 'testing'],
        effects: 'read-only',
        requires: ['Fase construccion aprobada'],
        ensures: ['Pruebas Happy + Unhappy en READY', 'Anti-slop en 0 hallazgos', 'Registro actualizado en contextbase/'],
        invariants: ['No cerrar con blockers, riesgos altos o contratos rotos'],
        forbiddenActions: ['Ocultar fallos de pruebas', 'Agregar atribución de IA en commits'],
      },
    ];
  }

  if (scale === 'medium' || scale === 'large' || scale === 'monorepo' || complexity === 'complex' || complexity === 'parallel' || isGreenfield) {
    return [
      {
        order: 0,
        id: 'terreno',
        title: 'Terreno e Inspección REA',
        leadRole: 'arquitecto',
        assignedRoles: ['arquitecto'],
        effects: 'read-only',
        requires: ['Objetivo humano o tarea registrada'],
        ensures: ['Escala y dominios clasificados', 'Fronteras examined/notExamined registradas', 'Riesgos y llamadores identificados'],
        invariants: ['Cero escrituras sobre código productivo en terreno'],
        forbiddenActions: ['Crear cimientos o estructura', 'Instalar dependencias o configurar acabados'],
      },
      {
        order: 1,
        id: 'planos',
        title: 'Planos, Contratos y Escenarios',
        leadRole: 'arquitecto',
        assignedRoles: ['arquitecto', 'guardian-calidad'],
        effects: 'read-only',
        requires: ['Fase terreno aprobada'],
        ensures: ['Contratos requires/ensures definidos', 'Happy + Unhappy Paths documentados', 'Dueños y fronteras disjuntas asignados'],
        invariants: ['No implementar sin planos aprobados'],
        forbiddenActions: ['Implementar módulos de estructura', 'Saltar a instalaciones o acabados'],
      },
      {
        order: 2,
        id: 'cimientos',
        title: 'Cimientos y Contratos Base',
        leadRole: 'ingeniero',
        assignedRoles: [...buildCrew],
        effects: 'mutating',
        requires: ['Fase planos aprobada'],
        ensures: ['Modelos, esquemas, validaciones de frontera y utilidades base listos', 'Línea base conductual grabada si aplica'],
        invariants: ['Compatibilidad de contratos y cero secretos expuestos'],
        forbiddenActions: ['Pintar o cerrar acabados antes de estructura', 'Omitir validaciones de entrada'],
      },
      {
        order: 3,
        id: 'estructura',
        title: 'Estructura y Lógica Central',
        leadRole: 'ingeniero',
        assignedRoles: [...buildCrew],
        effects: 'mutating',
        requires: ['Fase cimientos aprobada'],
        ensures: ['Módulos principales implementados dentro de las fronteras de cada dueño', 'Sin código duplicado ni atajos sin trigger'],
        invariants: ['Cada dueño modifica únicamente su ownershipBoundary'],
        forbiddenActions: ['Cerrar la obra sin pasar instalaciones', 'Invadir archivos de otro dueño'],
      },
      {
        order: 4,
        id: 'instalaciones',
        title: 'Instalaciones, Integración y Pruebas',
        leadRole: 'guardian-calidad',
        assignedRoles: ['ingeniero', 'testing', 'guardian-calidad'],
        effects: 'mutating',
        requires: ['Fase estructura aprobada'],
        ensures: ['Integración completa entre subsistemas', 'Pruebas Happy + Unhappy en READY', 'Contratos conductuales verificados'],
        invariants: ['Todo Unhappy Path crítico cubierto con evidencia'],
        forbiddenActions: ['Cerrar acabados con pruebas fallidas o riesgos altos'],
      },
      {
        order: 5,
        id: 'acabados',
        title: 'Acabados, Entrega y Memoria',
        leadRole: 'guardian-calidad',
        assignedRoles: ['guardian-calidad', 'docs-release'].filter((r) => crewIds.includes(r) || r === 'guardian-calidad'),
        effects: 'mutating',
        requires: ['Fase instalaciones aprobada'],
        ensures: ['EGM unificado en PASS', 'Anti-slop en 0 hallazgos', 'Documentación, changelog y memoria sincronizados'],
        invariants: ['Sin deriva doc-código ni residuos temporales'],
        forbiddenActions: ['Reintroducir cambios no verificados después de la compuerta'],
      },
    ];
  }

  // Escala small / estándar: 5 fases estrictas
  return [
    {
      order: 0,
      id: 'terreno',
      title: 'Terreno e Inspección REA',
      leadRole: 'arquitecto',
      assignedRoles: ['arquitecto'],
      effects: 'read-only',
      requires: ['Objetivo definido'],
      ensures: ['Alcance y fronteras examined/notExamined definidos', 'Llamadores y superficies detectados'],
      invariants: ['Sin cambios de código en terreno'],
      forbiddenActions: ['Saltar a cimientos o acabados'],
    },
    {
      order: 1,
      id: 'planos',
      title: 'Planos y Escenarios',
      leadRole: 'arquitecto',
      assignedRoles: ['arquitecto', 'guardian-calidad'],
      effects: 'read-only',
      requires: ['Fase terreno aprobada'],
      ensures: ['Contratos requires/ensures establecidos', 'Escenarios Happy + Unhappy enumerados'],
      invariants: ['Sin implementación antes de aprobar planos'],
      forbiddenActions: ['Editar código de producción'],
    },
    {
      order: 2,
      id: 'cimientos',
      title: 'Cimientos y Fronteras',
      leadRole: 'ingeniero',
      assignedRoles: [...buildCrew],
      effects: 'mutating',
      requires: ['Fase planos aprobada'],
      ensures: ['Tipos, contratos, validación y manejo de errores base implementados'],
      invariants: ['Fronteras fail-closed y manejo explícito de errores'],
      forbiddenActions: ['Ir a acabados sin completar estructura-instalaciones'],
    },
    {
      order: 3,
      id: 'estructura-instalaciones',
      title: 'Estructura, Integración y Pruebas',
      leadRole: 'ingeniero',
      assignedRoles: [...buildCrew, 'testing'],
      effects: 'mutating',
      requires: ['Fase cimientos aprobada'],
      ensures: ['Implementación mínima completa conectada', 'Pruebas Happy + Unhappy en READY'],
      invariants: ['Cero riesgos críticos/altos en el código tocado'],
      forbiddenActions: ['Avanzar a acabados sin pruebas positivas y negativas'],
    },
    {
      order: 4,
      id: 'acabados',
      title: 'Acabados y Cierre con Evidencia',
      leadRole: 'guardian-calidad',
      assignedRoles: ['guardian-calidad'],
      effects: 'read-only',
      requires: ['Fase estructura-instalaciones aprobada'],
      ensures: ['Anti-slop en 0', 'EGM unificado en PASS', 'Bitácora y memoria actualizadas'],
      invariants: ['Cierre respaldado por evidencia en disco'],
      forbiddenActions: ['Editar lógica sin re-ejecutar verificación'],
    },
  ];
}

function renderCrewBrief(member, blueprint) {
  return [
    `${SPECIALIST_MARKER_PREFIX} role=${member.id} -->`,
    `# ${member.name} (obra: ${blueprint.id})`,
    '',
    `> Contratado dinámicamente por \`${member.hiredBy}\` para la obra \`${blueprint.id}\` (${blueprint.domain}).`,
    '',
    `- **Rol:** ${member.id}`,
    `- **Efectos permitidos:** ${member.effects}`,
    `- **Fases activas:** ${member.activePhases.join(', ')}`,
    `- **Motivo:** ${member.reason}`,
    '',
    '## Checklist',
    ...member.checklist.map((item) => `- [ ] ${item}`),
    '',
  ].join('\n');
}

function provisionDynamicCrew(root, blueprint) {
  const dir = path.join(root, SPECIALISTS_DIR);
  fs.mkdirSync(dir, { recursive: true });
  const provisioned = [];
  for (const member of blueprint.organization.crew || []) {
    if (member.source !== 'synthesized') continue;
    const file = path.join(dir, `${member.id}.md`);
    if (fs.existsSync(file)) {
      try {
        const existing = fs.readFileSync(file, 'utf8');
        if (!existing.includes(SPECIALIST_MARKER_PREFIX)) continue;
      } catch {
        continue;
      }
    }
    writeAtomic(file, renderCrewBrief(member, blueprint));
    provisioned.push(path.relative(root, file).replace(/\\/g, '/'));
  }
  return provisioned;
}

export function renderBlueprintMarkdown(blueprint) {
  const lines = [
    `# Plano Maestro de Obra: ${blueprint.id}`,
    '',
    `- **Objetivo:** ${blueprint.goal}`,
    `- **Dominio:** ${blueprint.domain} | **Escala:** ${blueprint.scale} | **Topología:** ${blueprint.organization.topology}`,
    `- **Estado:** ${blueprint.status} | **Actualizado:** ${blueprint.updatedAt}`,
    '',
    '## Organización Jerárquica',
    '### Dueños',
  ];
  for (const o of blueprint.organization.owners) {
    lines.push(`- **${o.title}** (\`${o.id}\`) -> Frontera exclusiva: \`${o.ownershipBoundary.join(', ')}\``);
  }
  lines.push('', '### Directores');
  for (const l of blueprint.organization.leads) {
    lines.push(`- **${l.name}** (\`${l.id}\`, \`${l.effects}\`): ${l.responsibilities[0]}`);
  }
  lines.push('', '### Cuadrilla Contratada');
  for (const m of blueprint.organization.crew) {
    lines.push(`- **${m.name}** (\`${m.id}\`, contratado por \`${m.hiredBy}\`, fases: ${m.activePhases.join(', ')})`);
  }
  lines.push('', '## Fases Estrictas (Sin Saltar Pasos)');
  for (const ph of blueprint.phases) {
    const icon = ph.status === 'done' ? '[x]' : ph.status === 'active' ? '[>]' : '[ ]';
    lines.push(`- ${icon} **${ph.order + 1}. ${ph.title}** (\`${ph.id}\`, \`${ph.effects}\`, líder: \`${ph.leadRole}\`) — estado: \`${ph.status}\``);
    lines.push(`  - Requires: ${ph.requires.join('; ')}`);
    lines.push(`  - Ensures: ${ph.ensures.join('; ')}`);
    lines.push(`  - Prohibido ahora: ${ph.forbiddenActions.join('; ')}`);
  }
  return lines.join('\n') + '\n';
}

/**
 * Crea un plano maestro de obra autónomo con Dueño(s), Directores, Cuadrilla
 * y fases estrictas bloqueadas en secuencia (`terreno -> ... -> acabados`).
 */
export function createBlueprint(projectDir = process.cwd(), options = {}) {
  const root = path.resolve(projectDir || process.cwd());
  if (isHomeDir(root)) {
    throw cbError('CB_HOME_GUARD', 'blueprint.create', root, 'no se crean planos de obra dentro del directorio personal.');
  }
  const goal = String(options.goal || '').trim();
  if (!goal) {
    throw cbError('CB_USAGE', 'blueprint.create', root, 'goal es obligatorio para crear una obra.');
  }
  const rawId = options.id ? String(options.id).trim() : slugifyId(goal);
  const id = requireId(rawId, 'blueprint.create', 'id de obra');
  const dir = blueprintDir(root, id, 'blueprint.create');
  const bpFile = path.join(dir, 'blueprint.json');
  if (fs.existsSync(bpFile) && !options.force) {
    throw cbError('CB_BLUEPRINT_EXISTS', 'blueprint.create', bpFile, `la obra "${id}" ya existe (usa force: true para regenerar).`);
  }

  const intro = options.introspection || introspectProject(root, { goal, files: options.files || null, persist: false, budgetMs: 350 });
  const domainInfo = classifyProjectDomain(root, goal, intro);
  const complexity = options.complexity || (
    domainInfo.subsystems.length >= 2 || /\b(paralel|multi-?modulo|plataforma|sistema completo|hospital|puente|barco|monorepo)\b/i.test(goal)
      ? 'parallel'
      : intro.scale === 'micro' && goal.length < 70 && !domainInfo.isGreenfield
        ? 'trivial'
        : (intro.scale === 'large' || intro.scale === 'monorepo' || domainInfo.isGreenfield)
          ? 'complex'
          : 'standard'
  );
  const organization = synthesizeOrganization(domainInfo, intro.scale, domainInfo.detectedSpecialists);
  const crewIds = organization.crew.map((c) => c.id);
  const rawPhases = buildPhasesForScale(intro.scale, complexity, domainInfo.isGreenfield, crewIds);

  const phases = rawPhases.map((ph, idx) => ({
    ...ph,
    status: idx === 0 ? 'active' : 'locked',
    evidence: [],
    artifacts: [],
    gateResult: null,
    completedAt: null,
  }));

  const now = new Date().toISOString();
  const blueprint = {
    schemaVersion: '3.0.0',
    id,
    goal,
    domain: domainInfo.domain,
    domains: domainInfo.domains,
    scale: intro.scale,
    complexity,
    isGreenfield: domainInfo.isGreenfield,
    status: 'active',
    createdAt: now,
    updatedAt: now,
    organization,
    phases,
    provisionedCrewFiles: [],
    boundaries: {
      scopeMode: intro.boundaries.scopeMode,
      examinedCount: intro.boundaries.examinedCount,
      notExaminedCount: intro.boundaries.notExaminedCount,
    },
  };

  if (options.provisionCrew) {
    try {
      blueprint.provisionedCrewFiles = provisionDynamicCrew(root, blueprint);
    } catch {}
  }

  saveBlueprint(root, blueprint);
  updateActivePointer(root, blueprint);
  return blueprint;
}

/**
 * Obtiene la obra activa (o una puntual por `id`) sin efectos secundarios.
 */
export function getActiveBlueprint(projectDir = process.cwd(), id = null) {
  const root = path.resolve(projectDir || process.cwd());
  const targetId = resolveBlueprintId(root, id);
  if (!targetId) return null;
  const bp = readJsonSafe(blueprintJsonPath(root, targetId, 'blueprint.get'));
  return bp && Array.isArray(bp.phases) ? bp : null;
}

/**
 * Lista todas las obras registradas en el proyecto.
 */
export function listBlueprints(projectDir = process.cwd()) {
  const base = blueprintRoot(projectDir);
  if (!fs.existsSync(base)) return [];
  const items = [];
  for (const ent of fs.readdirSync(base, { withFileTypes: true })) {
    if (!ent.isDirectory() || !isValidId(ent.name)) continue;
    const bp = readJsonSafe(path.join(base, ent.name, 'blueprint.json'));
    if (!bp || !Array.isArray(bp.phases)) continue;
    const activePhase = bp.phases.find((p) => p.status === 'active') || null;
    items.push({
      id: bp.id,
      goal: bp.goal,
      domain: bp.domain,
      scale: bp.scale,
      status: bp.status,
      ownersCount: bp.organization && Array.isArray(bp.organization.owners) ? bp.organization.owners.length : 1,
      currentPhase: activePhase ? activePhase.id : null,
      updatedAt: bp.updatedAt,
    });
  }
  return items.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
}

/**
 * Verifica de manera estricta que no se intente saltar ninguna fase previa.
 */
export function assertPhaseAllowed(blueprint, targetPhaseId) {
  if (!blueprint || !Array.isArray(blueprint.phases)) {
    throw cbError('CB_BLUEPRINT_NOT_FOUND', 'blueprint.phaseOrder', String(targetPhaseId || ''), 'no hay una obra activa.');
  }
  const target = blueprint.phases.find((p) => p.id === targetPhaseId);
  if (!target) {
    throw cbError(
      'CB_USAGE',
      'blueprint.phaseOrder',
      String(targetPhaseId || ''),
      `fase inexistente "${targetPhaseId}" (válidas: ${blueprint.phases.map((p) => p.id).join(', ')}).`
    );
  }
  const incompletePrev = blueprint.phases.find((p) => p.order < target.order && p.status !== 'done');
  if (incompletePrev) {
    throw cbError(
      'CB_PHASE_ORDER',
      'blueprint.phaseOrder',
      targetPhaseId,
      `No se puede pasar a "${targetPhaseId}" mientras "${incompletePrev.id}" no esté completada y aprobada por compuerta.`
    );
  }
  return target;
}

/**
 * Graba contratos formales (`requires`/`ensures`/`invariants`) y casos de equivalencia conductual.
 */
export function recordBehaviorBaseline(projectDir = process.cwd(), id = null, payload = {}) {
  const root = path.resolve(projectDir || process.cwd());
  const targetId = resolveBlueprintId(root, id);
  if (!targetId) {
    throw cbError('CB_BLUEPRINT_NOT_FOUND', 'blueprint.contracts', root, 'no existe una obra activa para grabar contratos.');
  }
  const file = blueprintContractsPath(root, targetId, 'blueprint.contracts');
  const contracts = Array.isArray(payload.contracts) ? payload.contracts : [];
  const cases = Array.isArray(payload.cases) ? payload.cases : [];

  const data = {
    schemaVersion: '3.0.0',
    blueprintId: targetId,
    updatedAt: new Date().toISOString(),
    contracts: contracts.map((c, idx) => ({
      id: String((c && c.id) || `C-${idx + 1}`),
      name: String((c && c.name) || `Contrato ${idx + 1}`),
      requires: Array.isArray(c && c.requires) ? c.requires.map(String) : [],
      ensures: Array.isArray(c && c.ensures) ? c.ensures.map(String) : [],
      invariants: Array.isArray(c && c.invariants) ? c.invariants.map(String) : [],
    })),
    cases: cases.map((tc, idx) => ({
      id: String((tc && tc.id) || `BC-${idx + 1}`),
      description: String((tc && tc.description) || `Caso conductual ${idx + 1}`),
      file: tc && tc.file ? String(tc.file).replace(/\\/g, '/') : null,
      mustContain: Array.isArray(tc && tc.mustContain) ? tc.mustContain.map(String) : [],
      mustNotContain: Array.isArray(tc && tc.mustNotContain) ? tc.mustNotContain.map(String) : [],
      cmd: tc && tc.cmd ? String(tc.cmd) : null,
      args: Array.isArray(tc && tc.args) ? tc.args.map(String) : [],
      expectedExitCode: Number.isInteger(tc && tc.expectedExitCode) ? tc.expectedExitCode : 0,
      expectedStdoutIncludes: tc && tc.expectedStdoutIncludes ? String(tc.expectedStdoutIncludes) : null,
    })),
  };

  writeAtomic(file, JSON.stringify(data, null, 2) + '\n');
  return data;
}

/**
 * Verifica los contratos y casos conductuales grabados sin usar shell (`shell: false`).
 */
export function verifyBehaviorBaseline(projectDir = process.cwd(), id = null, options = {}) {
  const root = path.resolve(projectDir || process.cwd());
  const targetId = resolveBlueprintId(root, id);
  if (!targetId) {
    return { ok: true, total: 0, passed: 0, failed: 0, violations: [], missingBaseline: true };
  }
  const file = blueprintContractsPath(root, targetId, 'blueprint.verifyContracts');
  const baseline = readJsonSafe(file);
  if (!baseline || !Array.isArray(baseline.cases) || baseline.cases.length === 0) {
    return { ok: true, total: 0, passed: 0, failed: 0, violations: [], missingBaseline: true };
  }

  const runCommands = Boolean(options.runCommands);
  const violations = [];
  let passed = 0;

  for (const tc of baseline.cases) {
    const caseErrors = [];
    if (tc.file) {
      if (isSecretPath(tc.file)) {
        caseErrors.push(`acceso bloqueado a ruta sensible: ${tc.file}`);
      } else {
        let abs;
        try {
          abs = resolveInside(root, tc.file, { op: 'blueprint.verifyContracts', what: 'archivo de contrato' });
        } catch (err) {
          caseErrors.push(err.message);
          abs = null;
        }
        if (abs) {
          if (!fs.existsSync(abs)) {
            caseErrors.push(`archivo requerido no existe: ${tc.file}`);
          } else {
            const content = fs.readFileSync(abs, 'utf8');
            for (const needle of tc.mustContain || []) {
              if (!content.includes(needle)) caseErrors.push(`falta "${needle}" en ${tc.file}`);
            }
            for (const forbidden of tc.mustNotContain || []) {
              if (content.includes(forbidden)) caseErrors.push(`contenido prohibido "${forbidden}" presente en ${tc.file}`);
            }
          }
        }
      }
    }

    if (tc.cmd && runCommands) {
      try {
        const stdout = execFileSync(tc.cmd, tc.args || [], {
          cwd: root,
          encoding: 'utf8',
          shell: false,
          windowsHide: true,
          timeout: 5000,
          stdio: ['ignore', 'pipe', 'pipe'],
        });
        if (tc.expectedExitCode !== 0) {
          caseErrors.push(`exit code esperado ${tc.expectedExitCode}, obtenido 0`);
        }
        if (tc.expectedStdoutIncludes && !stdout.includes(tc.expectedStdoutIncludes)) {
          caseErrors.push(`stdout no contiene "${tc.expectedStdoutIncludes}"`);
        }
      } catch (err) {
        const code = typeof (err && err.status) === 'number' ? err.status : -1;
        if (code !== tc.expectedExitCode) {
          caseErrors.push(`comando falló con exit ${code} (esperado ${tc.expectedExitCode})`);
        }
        const stdout = String((err && err.stdout) || '');
        if (tc.expectedStdoutIncludes && !stdout.includes(tc.expectedStdoutIncludes)) {
          caseErrors.push(`stdout no contiene "${tc.expectedStdoutIncludes}"`);
        }
      }
    }

    if (caseErrors.length === 0) passed += 1;
    else violations.push({ id: tc.id, description: tc.description, errors: caseErrors });
  }

  return {
    ok: violations.length === 0,
    total: baseline.cases.length,
    passed,
    failed: violations.length,
    violations,
    missingBaseline: false,
  };
}

/**
 * Evalúa la compuerta de calidad determinista para una fase específica.
 */
export function gatePhase(projectDir = process.cwd(), id = null, phaseId = null, options = {}) {
  const root = path.resolve(projectDir || process.cwd());
  const blueprint = getActiveBlueprint(root, id);
  if (!blueprint) {
    throw cbError('CB_BLUEPRINT_NOT_FOUND', 'blueprint.gate', root, 'no existe una obra activa.');
  }
  const active = blueprint.phases.find((p) => p.status === 'active') || blueprint.phases[blueprint.phases.length - 1];
  const targetId = phaseId || (active && active.id);
  const target = assertPhaseAllowed(blueprint, targetId);

  const checks = [];
  const blockers = [];
  const evidence = [
    ...(Array.isArray(target.evidence) ? target.evidence : []),
    ...(Array.isArray(options.evidence) ? options.evidence.map(String) : []),
  ].filter(Boolean);
  const artifacts = [
    ...(Array.isArray(target.artifacts) ? target.artifacts : []),
    ...(Array.isArray(options.artifacts) ? options.artifacts.map(String) : []),
  ].filter(Boolean);

  // 1. Precondición: fases previas completas
  checks.push({ id: 'phase-order', ok: true, detail: `Fases previas a "${target.id}" completadas.` });

  // 2. Evidencia de la fase (postcondición mínima verificable)
  const hasEvidence = evidence.length > 0 || artifacts.length > 0 || Boolean(options.autoEvidence);
  checks.push({
    id: 'evidence',
    ok: hasEvidence,
    detail: hasEvidence ? `${evidence.length} evidencia(s), ${artifacts.length} artefacto(s).` : 'Falta evidencia o artefactos verificables de la fase.',
  });
  if (!hasEvidence) blockers.push(`Registra evidencia o artefactos para cerrar "${target.id}".`);

  // 3. Controles profundos en fases de integración/verificación/acabados
  const isVerificationPhase = ['instalaciones', 'estructura-instalaciones', 'verificacion-acabados', 'acabados'].includes(target.id);
  if (isVerificationPhase) {
    if (options.skipScenarioCheck !== true) {
      const cov = verifyScenarioCoverage(root, { files: options.files, base: options.base, goal: blueprint.goal });
      const covOk = cov.verdict === 'READY';
      checks.push({ id: 'scenarios', ok: covOk, detail: cov.summary });
      if (!covOk) blockers.push(`Cobertura Happy+Unhappy en ${cov.verdict} (${cov.readinessScore}/100).`);
    }

    if (fs.existsSync(path.join(root, '.git')) && options.skipSlopCheck !== true) {
      try {
        const sp = slop.scan(root, { base: options.base });
        const slopOk = !sp.findings || sp.findings.length === 0;
        checks.push({ id: 'slop', ok: slopOk, detail: slopOk ? '0 hallazgos.' : `${sp.findings.length} hallazgo(s) anti-slop.` });
        if (!slopOk) blockers.push(`Anti-slop reportó ${sp.findings.length} hallazgo(s).`);
      } catch {}
    }

    const contractRes = verifyBehaviorBaseline(root, blueprint.id, { runCommands: Boolean(options.runCommands) });
    if (!contractRes.missingBaseline) {
      checks.push({
        id: 'contracts',
        ok: contractRes.ok,
        detail: `${contractRes.passed}/${contractRes.total} caso(s) conductuales válidos.`,
      });
      if (!contractRes.ok) blockers.push(`Fallaron ${contractRes.failed} caso(s) conductuales de contracts.json.`);
    }

    if (options.runEgm === true) {
      const egmRes = egmUnifiedVerify(root, { base: options.base, files: options.files, persist: true });
      const egmOk = egmRes.verdict === 'PASS';
      checks.push({ id: 'egm-unified', ok: egmOk, detail: `Veredicto EGM unificado: ${egmRes.verdict}.` });
      if (!egmOk) blockers.push(`EGM unificado devolvió ${egmRes.verdict}.`);
    }
  }

  const nextPhase = blueprint.phases.find((p) => p.order === target.order + 1) || null;
  const passed = blockers.length === 0;
  return {
    passed,
    blueprintId: blueprint.id,
    phaseId: target.id,
    nextPhaseId: nextPhase ? nextPhase.id : null,
    checks,
    blockers,
    remediation: passed ? [] : blockers.map((b) => `Resolver antes de avanzar: ${b}`),
  };
}

/**
 * Avanza la fase activa de la obra tras aprobar su compuerta.
 * Nunca permite saltarse fases intermedias.
 */
export function advanceBlueprintPhase(projectDir = process.cwd(), id = null, options = {}) {
  const root = path.resolve(projectDir || process.cwd());
  const targetId = resolveBlueprintId(root, id);
  if (!targetId) {
    throw cbError('CB_BLUEPRINT_NOT_FOUND', 'blueprint.advance', root, 'no existe una obra activa.');
  }
  const file = blueprintJsonPath(root, targetId, 'blueprint.advance');
  if (!fs.existsSync(file)) {
    throw cbError('CB_BLUEPRINT_NOT_FOUND', 'blueprint.advance', file, `obra no encontrada: ${targetId}`);
  }

  return withLock(file, () => {
    const blueprint = readJsonSafe(file);
    if (!blueprint || !Array.isArray(blueprint.phases)) {
      throw cbError('CB_STATE_CORRUPT', 'blueprint.advance', file, 'blueprint.json está corrupto.');
    }
    const active = blueprint.phases.find((p) => p.status === 'active') || null;
    const requestedPhase = options.phase || (active && active.id);
    if (!requestedPhase) {
      return { advanced: false, alreadyCompleted: true, currentPhase: null, blueprint };
    }

    const phase = assertPhaseAllowed(blueprint, requestedPhase);
    const gate = options.verify === false
      ? { passed: true, phaseId: phase.id, checks: [{ id: 'skipped-verify', ok: true, detail: 'verify=false' }], blockers: [], remediation: [] }
      : gatePhase(root, blueprint.id, phase.id, options);

    if (!gate.passed) {
      phase.gateResult = gate;
      blueprint.updatedAt = new Date().toISOString();
      saveBlueprint(root, blueprint);
      if (options.strict) {
        throw cbError('CB_PHASE_GATE', 'blueprint.advance', phase.id, `compuerta rechazada para "${phase.id}": ${gate.blockers.join(' | ')}`);
      }
      return { advanced: false, gate, currentPhase: phase.id, blueprint };
    }

    const now = new Date().toISOString();
    phase.status = 'done';
    phase.completedAt = now;
    phase.gateResult = gate;
    if (Array.isArray(options.evidence)) {
      phase.evidence = Array.from(new Set([...(phase.evidence || []), ...options.evidence.map(String)]));
    }
    if (Array.isArray(options.artifacts)) {
      phase.artifacts = Array.from(new Set([...(phase.artifacts || []), ...options.artifacts.map(String)]));
    }

    const next = blueprint.phases.find((p) => p.order === phase.order + 1) || null;
    if (next) {
      next.status = 'active';
      blueprint.status = 'active';
    } else {
      blueprint.status = 'completed';
      blueprint.completedAt = now;
      try {
        memorySave(root, {
          title: `Obra completada: ${blueprint.id}`,
          content: `Objetivo: ${blueprint.goal}\nDominio: ${blueprint.domain}\nEscala: ${blueprint.scale}\nDueños: ${blueprint.organization.owners.length}\nFases cerradas: ${blueprint.phases.map((p) => p.id).join(' -> ')}`,
          type: 'architecture',
          scope: 'project',
          topic_key: `blueprint/${blueprint.id}`,
          tags: ['blueprint', blueprint.domain, blueprint.scale],
        });
      } catch {}
    }

    blueprint.updatedAt = now;
    saveBlueprint(root, blueprint);
    updateActivePointer(root, blueprint);
    return {
      advanced: true,
      completed: blueprint.status === 'completed',
      gate,
      previousPhase: phase.id,
      currentPhase: next ? next.id : null,
      blueprint,
    };
  });
}

/**
 * Resumen compacto (<= 350 caracteres) para el digest de cada turno.
 */
export function formatBlueprintForDigest(blueprint) {
  if (!blueprint || !Array.isArray(blueprint.phases)) return '';
  const total = blueprint.phases.length;
  const active = blueprint.phases.find((p) => p.status === 'active') || null;
  const ownersCount = blueprint.organization && Array.isArray(blueprint.organization.owners)
    ? blueprint.organization.owners.length
    : 1;
  const lines = [];
  if (!active) {
    lines.push(`- Obra \`${blueprint.id}\` completada (${total}/${total} fases, ${ownersCount} dueño(s)).`);
  } else {
    lines.push(`- Obra \`${blueprint.id}\` (${blueprint.domain}, ${ownersCount} dueño(s)) | Fase [${active.order + 1}/${total}]: \`${active.id}\` (${active.effects})`);
    if (active.forbiddenActions && active.forbiddenActions.length) {
      lines.push(`- Prohibido ahora: ${active.forbiddenActions.slice(0, 2).join('; ')}`);
    }
    if (active.ensures && active.ensures[0]) {
      lines.push(`- Compuerta: ${active.ensures[0]}`);
    }
  }
  const text = lines.join('\n');
  return text.length > 350 ? `${text.slice(0, 347)}...` : text;
}

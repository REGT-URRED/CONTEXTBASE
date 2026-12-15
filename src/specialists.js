import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { writeAtomic } from './fsutil.js';

export const SPECIALISTS_DIR = path.join('contextbase', 'specialists');
export const SPECIALISTS_SCHEMA = '1.0.0';
export const SPECIALIST_MARKER_PREFIX = '<!-- CONTEXTBASE:SPECIALIST';
const PLAN_MARKER = '<!-- CONTEXTBASE:SPECIALISTS-PLAN -->';
const OPENCODE_AGENTS_DIR = path.join('.opencode', 'agents');
const KILO_AGENTS_DIR = path.join('.kilo', 'agents');
const CLAUDE_AGENTS_DIR = path.join('.claude', 'agents');
const RELEASED_FILE = 'released.json';
const MANIFEST_FILE = 'active.json';
const PLAN_FILE = 'plan.md';
const PHILOSOPHY = 'No es la IA, es quien controla la IA';

/**
 * Catalogo universal de perfiles especialistas temporales.
 * Cada perfil se activa solo si el proyecto muestra evidencia concreta de necesidad.
 */
export const SPECIALIST_CATALOG = [
  {
    id: 'frontend',
    name: 'Especialista Frontend',
    color: '#38bdf8',
    focus: 'Interfaz, componentes, estado del cliente, estilos y accesibilidad',
    scope: 'Componentes visuales, rutas de UI, estado del cliente y estilos. No altera contratos de servidor ni infraestructura salvo necesidad justificada por el hilo.',
    checklist: [
      'Respetar los patrones de componentes, estilos y estado ya existentes en el proyecto.',
      'Cubrir accesibilidad: semantica, foco, teclado, contraste y estados de carga/error.',
      'Evitar dependencias nuevas sin evidencia de necesidad y sin aprobacion del hilo.',
      'Agregar o actualizar pruebas de componente/UI cuando el proyecto las tenga.'
    ]
  },
  {
    id: 'backend',
    name: 'Especialista Backend',
    color: '#22c55e',
    focus: 'APIs, logica de servidor, contratos HTTP y manejo de errores',
    scope: 'Rutas, controladores, servicios de servidor, validacion de entrada y contratos de API. No toca UI ni infraestructura salvo necesidad justificada por el hilo.',
    checklist: [
      'Mantener los contratos de API existentes y documentar cualquier cambio de forma compatible.',
      'Validar entradas y devolver errores tipados y consistentes.',
      'Evitar logica de negocio duplicada entre capas.',
      'Cubrir casos felices y de borde con pruebas cuando existan.'
    ]
  },
  {
    id: 'microservices',
    name: 'Especialista en Microservicios y Servicios',
    color: '#a855f7',
    focus: 'Fronteras entre servicios, contratos, idempotencia y observabilidad',
    scope: 'Separacion de servicios, contratos entre modulos, mensajeria, reintentos, idempotencia y trazabilidad. No reorganiza despliegues sin evidencia.',
    checklist: [
      'Respetar la frontera de cada servicio: no importar codigo interno de otro servicio.',
      'Mantener contratos versionados y compatibles entre productor y consumidor.',
      'Hacer idempotentes los consumidores y definir reintentos/timeouts explicitos.',
      'Agregar trazabilidad (correlacion, logs utiles) sin exponer secretos.'
    ]
  },
  {
    id: 'database',
    name: 'Especialista de Datos y Persistencia',
    color: '#f97316',
    focus: 'Esquemas, migraciones, consultas, indices y transacciones',
    scope: 'Modelo de datos, migraciones, consultas, indices y consistencia transaccional. No cambia APIs publicas sin coordinar con el hilo.',
    checklist: [
      'Toda migracion debe ser reversible o tener plan de rollback documentado.',
      'Evitar consultas N+1 y validar indices para los accesos nuevos.',
      'Mantener integridad referencial y transacciones en operaciones compuestas.',
      'No incluir datos sensibles en seeds, fixtures ni logs.'
    ]
  },
  {
    id: 'devops',
    name: 'Especialista DevOps e Infraestructura',
    color: '#eab308',
    focus: 'Contenedores, CI/CD, despliegue, configuracion y observabilidad operativa',
    scope: 'Dockerfiles, compose, pipelines, manifiestos de despliegue y configuracion de entorno. No cambia secretos ni credenciales reales.',
    checklist: [
      'Imagenes reproducibles y minimas; no hornear secretos en capas ni archivos.',
      'Pipelines deterministicos con pasos de verificacion y fallo rapido.',
      'Variables de entorno documentadas con valores de ejemplo seguros.',
      'Cambios de infraestructura acotados y reversibles.'
    ]
  },
  {
    id: 'testing',
    name: 'Especialista en Pruebas y Calidad',
    color: '#14b8a6',
    focus: 'Estrategia de pruebas, casos de borde, determinismo y regresiones',
    scope: 'Pruebas unitarias, de integracion y de contrato; fixtures y utilidades de prueba. No cambia codigo productivo salvo para hacerlo testeable sin romper contratos.',
    checklist: [
      'Cubrir el caso feliz, los bordes y al menos un caso de error por cambio.',
      'Pruebas deterministas: sin red, reloj real ni rutas absolutas dependientes del entorno.',
      'Preferir patrones Arrange-Act-Assert y nombres que describan comportamiento.',
      'Mantener la suite rapida y aislada entre pruebas.'
    ]
  },
  {
    id: 'mobile',
    name: 'Especialista Mobile',
    color: '#ec4899',
    focus: 'Android, iOS, React Native, Flutter y ciclo de vida movil',
    scope: 'Pantallas, navegacion, permisos y recursos nativos. No cambia contratos de backend salvo necesidad explicitamente coordinada.',
    checklist: [
      'Respetar las convenciones de la plataforma y del framework movil detectado.',
      'Cuidar permisos, ciclo de vida y consumo de bateria/red.',
      'Mantener accesibilidad y soporte de tamanos de pantalla diversos.',
      'Probar en el runner del proyecto o documentar la verificacion manual necesaria.'
    ]
  },
  {
    id: 'data',
    name: 'Especialista de Datos y Analitica',
    color: '#6366f1',
    focus: 'Pipelines de datos, notebooks, modelos y reproducibilidad',
    scope: 'Notebooks, pipelines de datos, transformaciones y modelos. No expone datos sensibles ni deja dependencias sin fijar.',
    checklist: [
      'Hacer reproducibles los experimentos: semillas, versiones y entradas explicitas.',
      'Separar transformacion, entrenamiento y evaluacion.',
      'No versionar datos sensibles ni credenciales en notebooks.',
      'Documentar metricas y supuestos del cambio.'
    ]
  },
  {
    id: 'cli',
    name: 'Especialista CLI y Herramientas',
    color: '#94a3b8',
    focus: 'Comandos, argumentos, codigos de salida y experiencia de terminal',
    scope: 'Comandos, parseo de argumentos, salida legible y codigos de salida. No cambia comportamiento existente sin compatibilidad.',
    checklist: [
      'Mantener codigos de salida coherentes (0 exito, 1 ejecucion, 2 uso).',
      'Validar flags y argumentos antes de cualquier efecto secundario.',
      'Mensajes de error accionables con formato uniforme.',
      'Cubrir caminos de uso invalido con pruebas.'
    ]
  }
];

const SPECIALIST_BY_ID = new Map(SPECIALIST_CATALOG.map((item) => [item.id, item]));

const IGNORE_DIRS = new Set([
  'node_modules', '.git', 'dist', 'build', 'out', '.next', '.nuxt', '.turbo',
  'coverage', '.venv', 'venv', '__pycache__', '.idea', '.vscode', '.worktrees',
  '.cache', '.changeset', 'vendor', 'target', '.pytest_cache', '.mypy_cache', '.tox',
  'contextbase', '.opencode', '.kilo', '.kilocode', '.claude', '.cursor', '.gemini',
  '.continue', '.windsurf', '.agents'
]);

const NPM_FRONTEND = [
  'react', 'react-dom', 'next', 'vue', 'nuxt', 'svelte', '@sveltejs/kit',
  '@angular/core', 'solid-js', 'preact', 'astro', 'vite', 'tailwindcss',
  'styled-components', '@emotion/react', '@reduxjs/toolkit', 'zustand',
  'react-router-dom', 'vue-router', 'pinia', '@remix-run/react'
];
const NPM_BACKEND = ['express', 'fastify', 'koa', '@hapi/hapi', 'hapi', '@nestjs/core', '@nestjs/common', 'restify', 'hono', '@adonisjs/core'];
const TEXT_BACKEND = ['fastapi', 'flask', 'django', 'starlette', 'tornado', 'aiohttp', 'gin-gonic/gin', 'labstack/echo', 'gofiber/fiber', 'axum', 'actix-web', 'rocket', 'spring-boot', 'laravel/framework', 'symfony/'];
const NPM_MESSAGING = ['kafkajs', 'kafka-node', 'amqplib', '@nestjs/microservices', 'bullmq', 'nats'];
const TEXT_MESSAGING = ['kafka', 'pika', 'rabbitmq', 'nats', 'celery'];
const NPM_DATABASE = ['prisma', '@prisma/client', 'drizzle-orm', 'typeorm', 'sequelize', 'mongoose', 'knex', 'pg', 'mysql', 'mysql2', 'sqlite3', 'better-sqlite3', 'mongodb', '@mikro-orm/core', 'objection', 'slonik', '@planetscale/database', 'postgres'];
const TEXT_DATABASE = ['sqlalchemy', 'psycopg2', 'psycopg', 'alembic', 'peewee', 'tortoise-orm', 'pymongo', 'asyncpg', 'gorm.io', 'jackc/pgx', 'diesel', 'sea-orm', 'flyway', 'liquibase', 'hibernate'];
const NPM_TESTING = ['jest', 'vitest', 'mocha', 'ava', 'tap', '@playwright/test', 'playwright', 'cypress', '@testing-library/react', '@testing-library/dom', 'supertest', 'chai', 'karma', 'jasmine', 'ts-jest', 'nyc', 'uvu'];
const TEXT_TESTING = ['pytest', 'tox'];
const NPM_MOBILE = ['react-native', 'expo', '@react-navigation/native', 'expo-router', '@capacitor/core'];
const NPM_DATA = ['pandas', 'numpy', 'torch', 'tensorflow', 'scikit-learn', 'dbt-core', 'pyspark', 'apache-airflow', 'jupyter', 'notebook'];
const TEXT_DATA = ['pandas', 'numpy', 'torch', 'tensorflow', 'scikit-learn', 'dbt-core', 'pyspark', 'jupyter'];
const NPM_CLI = ['commander', 'yargs', 'cac', 'meow', '@oclif/core', 'ink', 'sade', 'arg'];
const TEXT_CLI = ['click', 'typer', 'clap', 'cobra', 'urfave/cli'];

const MANIFEST_NAMES = new Set(['package.json', 'go.mod', 'Cargo.toml', 'pyproject.toml', 'pom.xml', 'build.gradle', 'build.gradle.kts', 'composer.json']);

const FILE_PATTERNS = {
  frontend: [/\.(tsx|jsx|vue|svelte)$/i, /\.(css|scss|sass|less)$/i, /(^|\/)(components|pages|views|ui|styles|public)\//i],
  backend: [/(^|\/)(server|api|routes|controllers|handlers|middleware|backend)\//i, /\.(controller|service|route|resolver)\.(js|ts|py|go|rs|java)$/i],
  microservices: [/(^|\/)(services|gateway|k8s|kubernetes|helm|deploy)\//i, /^docker-compose.*\.ya?ml$/i],
  database: [/(^|\/)(migrations?|prisma|seeds?|schemas?)\//i, /\.sql$/i, /schema\.prisma$/i],
  devops: [/(^|\/)Dockerfile$/i, /^docker-compose.*\.ya?ml$/i, /^\.github\/workflows\//i, /\.tf$/i, /(^|\/)(k8s|kubernetes|helm|ansible)\//i, /^\.gitlab-ci\.yml$/i],
  testing: [/(^|\/)(tests?|__tests__|specs?)\//i, /\.(test|spec)\.[a-z0-9]+$/i, /_test\.go$/i, /^test_.*\.py$/i],
  mobile: [/(^|\/)(android|ios)\//i, /\.(swift|kt|dart)$/i, /^pubspec\.yaml$/i],
  data: [/\.ipynb$/i, /(^|\/)(notebooks?|pipelines?|dbt)\//i, /^dbt_project\.yml$/i],
  cli: [/^bin\//i, /(^|\/)(cli|commands?)\//i, /^cmd\/.*\.go$/i]
};

function hashText(value) {
  return createHash('sha256').update(String(value)).digest('hex');
}

function normalizeRel(value) {
  return String(value || '').replace(/\\/g, '/').replace(/^\.\//, '');
}

function isHomeDirectory(projectDir) {
  try {
    const root = path.resolve(projectDir);
    const home = path.resolve(os.homedir());
    return process.platform === 'win32' ? root.toLowerCase() === home.toLowerCase() : root === home;
  } catch {
    return false;
  }
}

function isInsideRoot(root, abs) {
  const rel = path.relative(path.resolve(root), path.resolve(abs));
  return Boolean(rel) && !rel.startsWith('..') && !path.isAbsolute(rel);
}

function isAllowedOwnedPath(relPath) {
  const p = normalizeRel(relPath);
  if (p === 'contextbase/specialists/plan.md' || p === 'contextbase/specialists/active.json') return true;
  if (/^contextbase\/specialists\/[a-z0-9_-]+\.md$/i.test(p)) return true;
  if (/^\.opencode\/agents\/cb-[a-z0-9_-]+\.md$/i.test(p)) return true;
  if (/^\.kilo\/agents\/cb-[a-z0-9_-]+\.md$/i.test(p)) return true;
  if (/^\.claude\/agents\/cb-[a-z0-9_-]+\.md$/i.test(p)) return true;
  return false;
}

function hasSpecialistMarker(content) {
  return typeof content === 'string' && content.includes('<!-- CONTEXTBASE:SPECIALIST ');
}

function hasAnyOwnedMarker(content) {
  return typeof content === 'string' && (content.includes('<!-- CONTEXTBASE:SPECIALIST ') || content.includes(PLAN_MARKER));
}

function readText(file, maxBytes = 200 * 1024) {
  try {
    const stat = fs.statSync(file);
    if (!stat.isFile() || stat.size > maxBytes) return '';
    return fs.readFileSync(file, 'utf8');
  } catch {
    return '';
  }
}

function readJsonFile(file) {
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function walkProjectFiles(root, options = {}) {
  const limit = options.limit || 4000;
  const maxDepth = options.maxDepth || 6;
  const out = [];
  const stack = [{ abs: root, rel: '', depth: 0 }];
  while (stack.length && out.length < limit) {
    const current = stack.pop();
    let entries;
    try {
      entries = fs.readdirSync(current.abs, { withFileTypes: true });
    } catch {
      continue;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      const rel = current.rel ? `${current.rel}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        if (IGNORE_DIRS.has(entry.name)) continue;
        if (current.depth + 1 <= maxDepth) stack.push({ abs: path.join(current.abs, entry.name), rel, depth: current.depth + 1 });
      } else if (entry.isFile()) {
        out.push(rel);
        if (out.length >= limit) break;
      }
    }
  }
  return out.sort();
}

function detectHosts(root) {
  const hosts = [];
  if (fs.existsSync(path.join(root, '.opencode')) || fs.existsSync(path.join(root, 'opencode.json')) || fs.existsSync(path.join(root, 'opencode.jsonc'))) hosts.push('opencode');
  if (fs.existsSync(path.join(root, '.kilo')) || fs.existsSync(path.join(root, '.kilocode')) || fs.existsSync(path.join(root, 'kilo.json')) || fs.existsSync(path.join(root, 'kilo.jsonc'))) hosts.push('kilo');
  if (fs.existsSync(path.join(root, '.claude')) || fs.existsSync(path.join(root, 'CLAUDE.md'))) hosts.push('claude');
  return hosts;
}

function buildContext(root, files) {
  const pkg = readJsonFile(path.join(root, 'package.json')) || {};
  const deps = new Set();
  const absorbPkg = (manifest) => {
    if (!manifest || typeof manifest !== 'object') return;
    for (const group of ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies']) {
      const value = manifest[group];
      if (!value || typeof value !== 'object') continue;
      for (const name of Object.keys(value)) deps.add(String(name).toLowerCase());
    }
  };
  absorbPkg(pkg);
  // Proyectos con servicios o paquetes en subdirectorios: leer sus manifiestos para no perder la evidencia.
  const servicePkgs = files
    .filter((file) => file !== 'package.json' && path.posix.basename(file) === 'package.json' && file.split('/').length <= 4)
    .slice(0, 20);
  for (const file of servicePkgs) absorbPkg(readJsonFile(path.join(root, file)));
  const texts = {
    py: [readText(path.join(root, 'pyproject.toml')), readText(path.join(root, 'requirements.txt')), readText(path.join(root, 'requirements-dev.txt'))].join('\n').toLowerCase(),
    rust: readText(path.join(root, 'Cargo.toml')).toLowerCase(),
    go: readText(path.join(root, 'go.mod')).toLowerCase(),
    java: [readText(path.join(root, 'pom.xml')), readText(path.join(root, 'build.gradle')), readText(path.join(root, 'build.gradle.kts'))].join('\n').toLowerCase(),
    ruby: readText(path.join(root, 'Gemfile')).toLowerCase(),
    php: (() => {
      const parsed = readJsonFile(path.join(root, 'composer.json')) || {};
      return `${readText(path.join(root, 'composer.json'))}\n${JSON.stringify(parsed)}`.toLowerCase();
    })()
  };
  const allText = Object.values(texts).join('\n');
  const textTokens = new Set(allText.split(/[^a-z0-9@/_.-]+/i).filter(Boolean));
  const textHas = (token) => {
    const value = String(token || '').toLowerCase();
    if (!value) return false;
    if (/[/@.-]/.test(value)) return allText.includes(value);
    return textTokens.has(value);
  };
  return {
    root,
    files,
    fileSet: new Set(files),
    pkg,
    deps,
    pkgHasDep: (name) => deps.has(String(name || '').toLowerCase()),
    depPresent: (name) => deps.has(String(name || '').toLowerCase()) || textHas(name),
    textHas,
    allText
  };
}

function composeServiceInfo(root, files) {
  let best = { count: 0, file: null };
  for (const file of files) {
    const base = path.posix.basename(file).toLowerCase();
    if (!/^(docker-)?compose(\.[a-z0-9-]+)?\.ya?ml$/.test(base)) continue;
    const text = readText(path.join(root, file), 256 * 1024);
    if (!text) continue;
    const lines = text.split(/\r?\n/);
    let inServices = false;
    let serviceIndent = null;
    const names = [];
    for (const line of lines) {
      if (/^\s*$/.test(line) || /^\s*#/.test(line)) continue;
      if (!inServices) {
        if (/^services:\s*(?:#.*)?$/.test(line)) {
          inServices = true;
          serviceIndent = null;
        }
        continue;
      }
      const indentMatch = line.match(/^([ \t]+)/);
      if (!indentMatch) {
        inServices = false;
        continue;
      }
      const indent = indentMatch[1];
      if (serviceIndent === null) serviceIndent = indent;
      if (indent === serviceIndent) {
        const match = line.slice(indent.length).match(/^([A-Za-z0-9_.-]+):\s*(?:#.*)?$/);
        if (match) names.push(match[1]);
      }
    }
    const unique = new Set(names).size;
    if (unique > best.count) best = { count: unique, file };
  }
  return best;
}

function k8sManifestFiles(root, files) {
  const candidates = files.filter((file) => {
    if (!/\.ya?ml$/i.test(file)) return false;
    if (/(^|\/)(k8s|kubernetes|helm|charts|deploy|manifests)\//i.test(file)) return true;
    return /(^|\/)(deployment|statefulset|daemonset|service|ingress|kustomization)\.ya?ml$/i.test(file);
  }).slice(0, 30);
  const out = [];
  for (const file of candidates) {
    const text = readText(path.join(root, file), 64 * 1024);
    if (/^\s*kind:\s*(Deployment|StatefulSet|DaemonSet|Service|Ingress)\b/m.test(text)) out.push(file);
  }
  return out;
}

function serviceDirectories(files) {
  const dirs = new Set();
  for (const file of files) {
    const base = path.posix.basename(file);
    if (!MANIFEST_NAMES.has(base)) continue;
    const parts = file.split('/');
    if (parts.length < 2) continue;
    const dir = parts.slice(0, -1).join('/');
    if (/(^|\/)(node_modules|fixtures?|examples?|tests?|docs?)(\/|$)/i.test(dir)) continue;
    dirs.add(dir);
  }
  return Array.from(dirs).sort();
}
/**
 * Detecta las necesidades reales del proyecto con evidencia determinista.
 * No usa lenguaje natural ni README: solo manifiestos, dependencias y archivos.
 */
export function detectSpecialistNeeds(projectDir = process.cwd()) {
  const root = path.resolve(projectDir);
  const files = walkProjectFiles(root);
  const ctx = buildContext(root, files);
  const serviceDirs = serviceDirectories(files);
  const compose = composeServiceInfo(root, files);
  const k8sFiles = k8sManifestFiles(root, files);
  const needs = [];

  const add = (id, evidence) => {
    const meta = SPECIALIST_BY_ID.get(id);
    if (!meta) return;
    const unique = Array.from(new Set((evidence || []).filter(Boolean))).slice(0, 6);
    if (!unique.length) return;
    needs.push({
      id: meta.id,
      name: meta.name,
      color: meta.color,
      focus: meta.focus,
      evidence: unique,
      signature: hashText(JSON.stringify([meta.id, ...unique]))
    });
  };

  // frontend
  {
    const evidence = [];
    for (const dep of NPM_FRONTEND) {
      if (evidence.length >= 4) break;
      if (ctx.pkgHasDep(dep)) evidence.push('dependencia: ' + dep);
    }
    const uiFiles = files.filter((file) => /\.(tsx|jsx|vue|svelte)$/i.test(file));
    for (const file of uiFiles.slice(0, 3)) evidence.push('archivo UI: ' + file);
    add('frontend', evidence);
  }

  // backend
  {
    const evidence = [];
    for (const dep of NPM_BACKEND) {
      if (evidence.length >= 4) break;
      if (ctx.pkgHasDep(dep)) evidence.push('dependencia: ' + dep);
    }
    for (const token of TEXT_BACKEND) {
      if (evidence.length >= 6) break;
      if (ctx.textHas(token)) evidence.push('framework: ' + token);
    }
    if (ctx.textHas('net/http') && ctx.fileSet.has('go.mod')) evidence.push('go.mod: net/http');
    const serverFiles = files.filter((file) =>
      /(^|\/)(pages\/api|app\/api|server|backend)\/.*\.(js|jsx|ts|tsx|mjs|cjs|py|go|rs|java)$/i.test(file)
    );
    for (const file of serverFiles.slice(0, 2)) evidence.push('archivo de servidor: ' + file);
    add('backend', evidence);
  }

  // microservices
  {
    const evidence = [];
    if (serviceDirs.length >= 2) evidence.push('manifiestos de servicio en: ' + serviceDirs.slice(0, 4).join(', '));
    if (compose.count >= 2) evidence.push((compose.file || 'docker-compose') + ' con ' + compose.count + ' servicios');
    if (k8sFiles.length) evidence.push('manifiestos k8s: ' + k8sFiles.slice(0, 2).join(', '));
    for (const dep of NPM_MESSAGING) {
      if (evidence.length >= 5) break;
      if (ctx.pkgHasDep(dep)) evidence.push('mensajeria: ' + dep);
    }
    for (const token of TEXT_MESSAGING) {
      if (evidence.length >= 5) break;
      if (ctx.textHas(token)) evidence.push('mensajeria: ' + token);
    }
    add('microservices', evidence);
  }

  // database
  {
    const evidence = [];
    for (const dep of NPM_DATABASE) {
      if (evidence.length >= 4) break;
      if (ctx.pkgHasDep(dep)) evidence.push('dependencia: ' + dep);
    }
    for (const token of TEXT_DATABASE) {
      if (evidence.length >= 6) break;
      if (ctx.textHas(token)) evidence.push('motor/orm: ' + token);
    }
    const dataFiles = files.filter((file) =>
      /\.sql$/i.test(file) || /schema\.prisma$/i.test(file) || /(^|\/)migrations?\/.*\.(js|ts|py|rb|go)$/i.test(file)
    );
    for (const file of dataFiles.slice(0, 3)) evidence.push('archivo de datos: ' + file);
    add('database', evidence);
  }

  // devops
  {
    const devopsFiles = files.filter((file) =>
      /(^|\/)(Dockerfile|Jenkinsfile|Caddyfile|Procfile|fly\.toml|render\.yaml|vercel\.json|netlify\.toml|Chart\.yaml|docker-compose(?:[.-][^/]*)?\.ya?ml|compose\.ya?ml)$/i.test(file)
      || /\.dockerfile$/i.test(file)
      || /^\.github\/workflows\/.+\.ya?ml$/i.test(file)
      || /^\.gitlab-ci\.yml$/i.test(file)
      || /\.tf$/i.test(file)
      || /(^|\/)(k8s|kubernetes|helm|ansible)\//i.test(file)
      || /(^|\/)(nginx\.conf|ansible\.cfg)$/i.test(file)
    );
    const evidence = [];
    for (const file of devopsFiles.slice(0, 4)) evidence.push('archivo de despliegue: ' + file);
    if (devopsFiles.length > 4) evidence.push('total de archivos de despliegue: ' + devopsFiles.length);
    add('devops', evidence);
  }

  // testing
  {
    const evidence = [];
    for (const dep of NPM_TESTING) {
      if (evidence.length >= 3) break;
      if (ctx.pkgHasDep(dep)) evidence.push('dependencia de pruebas: ' + dep);
    }
    for (const token of TEXT_TESTING) {
      if (evidence.length >= 5) break;
      if (ctx.textHas(token)) evidence.push('framework de pruebas: ' + token);
    }
    const scripts = ctx.pkg.scripts && typeof ctx.pkg.scripts === 'object' ? ctx.pkg.scripts : {};
    for (const [name, command] of Object.entries(scripts)) {
      if (evidence.length >= 6) break;
      if (/^test(:|$)/i.test(name) && /(node\s+--test|jest|vitest|mocha|pytest|phpunit|go test|cargo test|playwright|cypress)/i.test(String(command))) {
        evidence.push('script de pruebas: npm ' + name);
      }
    }
    const testFiles = files.filter((file) =>
      /\.(test|spec)\.[a-z0-9]+$/i.test(file)
      || /_test\.go$/i.test(file)
      || /(^|\/)test_[^/]+\.py$/i.test(file)
      || /(^|\/)(tests?|__tests__|specs?)\/.+\.(js|jsx|ts|tsx|mjs|cjs|py|rb|go|rs|java|cs|php)$/i.test(file)
    );
    for (const file of testFiles.slice(0, 3)) evidence.push('prueba: ' + file);
    add('testing', evidence);
  }

  // mobile
  {
    const evidence = [];
    for (const dep of NPM_MOBILE) {
      if (evidence.length >= 4) break;
      if (ctx.pkgHasDep(dep)) evidence.push('dependencia: ' + dep);
    }
    const mobileFiles = files.filter((file) =>
      /(^|\/)(android|ios)\/(.*build\.gradle|.*AndroidManifest\.xml|Podfile|.*project\.pbxproj)$/i.test(file)
      || /(^|\/)pubspec\.yaml$/i.test(file)
      || /\.(swift|kt|dart)$/i.test(file)
    );
    for (const file of mobileFiles.slice(0, 3)) evidence.push('archivo movil: ' + file);
    add('mobile', evidence);
  }

  // data
  {
    const evidence = [];
    for (const dep of NPM_DATA) {
      if (evidence.length >= 3) break;
      if (ctx.pkgHasDep(dep)) evidence.push('dependencia: ' + dep);
    }
    for (const token of TEXT_DATA) {
      if (evidence.length >= 5) break;
      if (ctx.textHas(token)) evidence.push('libreria de datos: ' + token);
    }
    const dataFiles = files.filter((file) =>
      /\.ipynb$/i.test(file)
      || /(^|\/)(notebooks?|pipelines?|dbt)\//i.test(file)
      || /(^|\/)dbt_project\.yml$/i.test(file)
    );
    for (const file of dataFiles.slice(0, 3)) evidence.push('archivo de datos: ' + file);
    add('data', evidence);
  }

  // cli
  {
    const evidence = [];
    if (ctx.pkg.bin) evidence.push('package.json con bin');
    for (const dep of NPM_CLI) {
      if (evidence.length >= 4) break;
      if (ctx.pkgHasDep(dep)) evidence.push('dependencia: ' + dep);
    }
    for (const token of TEXT_CLI) {
      if (evidence.length >= 5) break;
      if (ctx.textHas(token)) evidence.push('libreria CLI: ' + token);
    }
    const cliFiles = files.filter((file) =>
      /^bin\/[^/]+\.(js|mjs|cjs|sh|ps1|py)$/i.test(file) || /^cmd\/.*\.go$/i.test(file)
    );
    for (const file of cliFiles.slice(0, 2)) evidence.push('archivo CLI: ' + file);
    add('cli', evidence);
  }

  const fingerprint = hashText(needs.map((need) => `${need.id}:${need.signature}`).join('|'));
  return {
    project: path.basename(root),
    totalFiles: files.length,
    fingerprint,
    hosts: detectHosts(root),
    needs
  };
}

function readManifestInfo(root) {
  const file = path.join(root, SPECIALISTS_DIR, MANIFEST_FILE);
  if (!fs.existsSync(file)) return { exists: false, manifest: null, corrupt: false };
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return { exists: true, manifest: null, corrupt: true };
    if (!Array.isArray(parsed.roles)) parsed.roles = [];
    const owned = Array.isArray(parsed.ownedFiles) ? parsed.ownedFiles : [];
    parsed.ownedFiles = owned
      .filter((entry) => entry && isAllowedOwnedPath(entry.path))
      .map((entry) => ({ path: normalizeRel(entry.path), role: entry.role ? String(entry.role) : null, sha256: entry.sha256 ? String(entry.sha256) : '' }));
    return { exists: true, manifest: parsed, corrupt: false };
  } catch {
    return { exists: true, manifest: null, corrupt: true };
  }
}

/**
 * Manifiesto activo de la cuadrilla (o null si no hay roles provisionados).
 */
export function readSpecialists(projectDir = process.cwd()) {
  const root = path.resolve(projectDir);
  const info = readManifestInfo(root);
  return info.manifest && info.manifest.roles && info.manifest.roles.length ? info.manifest : null;
}

function readReleasedState(root) {
  const file = path.join(root, SPECIALISTS_DIR, RELEASED_FILE);
  if (!fs.existsSync(file)) return null;
  const parsed = readJsonFile(file);
  return parsed || null;
}

function isRoleSuppressed(released, need, currentFingerprint) {
  if (!released || typeof released !== 'object') return false;
  // Retiro total: suprime mientras la huella global de necesidad no cambie.
  if (released.fingerprint) return released.fingerprint === currentFingerprint;
  const roles = released.roles && typeof released.roles === 'object' ? released.roles : null;
  if (roles && need && Object.prototype.hasOwnProperty.call(roles, need.id)) {
    return roles[need.id] === '*' || roles[need.id] === need.signature;
  }
  return false;
}

function scanOwnedMarkerFiles(root) {
  const out = [];
  const dirs = [
    { abs: path.join(root, SPECIALISTS_DIR), kind: 'specialists' },
    { abs: path.join(root, OPENCODE_AGENTS_DIR), kind: 'opencode' },
    { abs: path.join(root, KILO_AGENTS_DIR), kind: 'kilo' },
    { abs: path.join(root, CLAUDE_AGENTS_DIR), kind: 'claude' }
  ];
  for (const dir of dirs) {
    let entries;
    try {
      entries = fs.readdirSync(dir.abs, { withFileTypes: true });
    } catch {
      continue;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (!entry.isFile()) continue;
      let relPath = null;
      let role = null;
      if (dir.kind === 'specialists') {
        if (entry.name === PLAN_FILE) relPath = 'contextbase/specialists/plan.md';
        else if (/^[a-z0-9_-]+\.md$/i.test(entry.name)) {
          relPath = 'contextbase/specialists/' + entry.name;
          role = entry.name.replace(/\.md$/i, '').toLowerCase();
        }
      } else if (/^cb-[a-z0-9_-]+\.md$/i.test(entry.name)) {
        const hostDir = dir.kind === 'kilo' ? '.kilo/agents/' : dir.kind === 'claude' ? '.claude/agents/' : '.opencode/agents/';
        relPath = hostDir + entry.name;
        role = entry.name.replace(/^cb-/i, '').replace(/\.md$/i, '').toLowerCase();
      }
      if (!relPath) continue;
      const abs = path.join(dir.abs, entry.name);
      const content = readText(abs, 512 * 1024);
      if (!hasAnyOwnedMarker(content)) continue;
      const match = content.match(/<!-- CONTEXTBASE:SPECIALIST role=([a-z0-9_-]+)/i);
      if (match) role = match[1].toLowerCase();
      out.push({ path: relPath, role, abs });
    }
  }
  return out;
}

function renderSpecialistBrief(role, need, project) {
  const lines = [];
  lines.push(`${SPECIALIST_MARKER_PREFIX} role=${role.id} -->`);
  lines.push(`# ${role.name} (cuadrilla temporal)`);
  lines.push('');
  lines.push(`> Generado por ContextBase para el proyecto \`${project}\`. Es un agente temporal: vive solo en este proyecto y se retira con \`contextbase specialists release\`.`);
  lines.push('');
  lines.push(`- **Rol:** ${role.id}`);
  lines.push(`- **Enfoque:** ${role.focus}`);
  lines.push('- **Evidencia de necesidad:**');
  for (const item of need.evidence) lines.push(`  - ${item}`);
  lines.push('');
  lines.push('## Alcance');
  lines.push(role.scope);
  lines.push('');
  lines.push('## Checklist de trabajo');
  for (const item of role.checklist) lines.push(`- [ ] ${item}`);
  lines.push('');
  lines.push('## Contrato de delegacion');
  lines.push('- Delegar a este perfil los cambios del hilo que toquen su enfoque; el perfil no sale de su hilo asignado.');
  lines.push('- Leer la evidencia y los archivos asignados antes de editar; no explorar todo el repositorio.');
  lines.push('- Al terminar, reportar en `result.md`: que se hizo, archivos tocados, verificacion y pendientes.');
  lines.push('- Si la evidencia de necesidad desaparece, el latido retira este perfil automaticamente.');
  return lines.join('\n') + '\n';
}

function renderHostSubagent(role, need, project, host = 'opencode') {
  const description = `${role.name}: ${role.focus} (ContextBase temporal)`.replace(/"/g, "'");
  const lines = [];
  lines.push('---');
  if (host === 'claude') lines.push(`name: cb-${role.id}`);
  lines.push(`description: "${description}"`);
  if (host !== 'claude') lines.push('mode: subagent');
  lines.push('---');
  lines.push(`${SPECIALIST_MARKER_PREFIX} role=${role.id} -->`);
  lines.push(`# ${role.name}`);
  lines.push('');
  lines.push(`Eres el ${role.name.toLowerCase()} temporal del proyecto \`${project}\`, asignado automaticamente por ContextBase segun la necesidad detectada.`);
  lines.push(`Enfoque: ${role.focus}.`);
  lines.push('');
  lines.push(role.scope);
  lines.push('');
  lines.push('Checklist de trabajo:');
  for (const item of role.checklist) lines.push(`- ${item}`);
  lines.push('');
  lines.push('Reglas: trabaja solo en el hilo y archivos asignados, reporta que hiciste y como lo verificaste, y no salgas de tu rol sin justificarlo.');
  lines.push('');
  lines.push('Evidencia de necesidad: ' + need.evidence.join('; ') + '.');
  return lines.join('\n') + '\n';
}
function renderPlan(detection, roles, conflicts = []) {
  const lines = [];
  lines.push(PLAN_MARKER);
  lines.push('# Plan de Cuadrilla Temporal de Especialistas');
  lines.push('');
  lines.push(`Proyecto: \`${detection.project}\` | Archivos analizados: ${detection.totalFiles} | Huella de necesidad: \`${detection.fingerprint}\``);
  lines.push('');
  if (!roles.length) {
    lines.push('## Sin necesidad activa');
    lines.push('No se detectaron necesidades que justifiquen especialistas. No hay cuadrilla provisionada.');
    lines.push('');
    lines.push('## Politica de vida util (temporal)');
    lines.push('- La cuadrilla se provisiona automaticamente solo cuando el proyecto muestra evidencia de necesidad.');
    lines.push('- Si se elimina la carpeta del proyecto, la cuadrilla y sus archivos desaparecen con ella: nunca se escribe configuracion global.');
    return lines.join('\n') + '\n';
  }
  lines.push('## Necesidades detectadas y especialistas activos');
  lines.push('');
  lines.push('| Especialista | Enfoque | Evidencia de necesidad | Archivo |');
  lines.push('| --- | --- | --- | --- |');
  for (const role of roles) {
    const evidence = (role.evidence || []).join('; ').replace(/\|/g, '/');
    lines.push(`| ${role.name} (\`${role.id}\`) | ${role.focus} | ${evidence} | ${role.file ? '`' + role.file + '`' : '(conflicto)'} |`);
  }
  lines.push('');
  lines.push('## Politica de vida util (temporal)');
  lines.push('- La cuadrilla se provisiona automaticamente segun la necesidad detectada en este proyecto (no por defecto).');
  lines.push('- Cada rol vive solo dentro del proyecto: `contextbase/specialists/` y, si el host esta presente, un subagente nativo en `.opencode/agents/cb-<rol>.md` (OpenCode), `.kilo/agents/cb-<rol>.md` (Kilo) o `.claude/agents/cb-<rol>.md` (Claude Code). Otros hosts usan los briefs canonicos y el digest.');
  lines.push('- Si la necesidad desaparece, el siguiente latido retira el rol automaticamente.');
  lines.push('- Al cerrar la construccion: `contextbase specialists release` retira la cuadrilla completa; no vuelve a activarse hasta que la necesidad cambie.');
  lines.push('- Si se elimina la carpeta del proyecto, la cuadrilla y sus archivos desaparecen con ella: nunca se escribe configuracion global.');
  lines.push('');
  lines.push('## Delegacion');
  lines.push('- Usar cada perfil solo en los hilos y archivos que correspondan a su enfoque (`contextbase/specialists/<rol>.md`).');
  lines.push('- Los subagentes de la Telarana reciben los perfiles relevantes en `subagents.json` (`specialists` y `specialistDirectives`).');
  if (conflicts.length) {
    lines.push('');
    lines.push('## Conflictos');
    for (const conflict of conflicts) lines.push(`- \`${conflict.path}\`: ${conflict.reason}. No se sobrescribio.`);
  }
  return lines.join('\n') + '\n';
}

function sameManifest(a, b) {
  if (!a || !b) return false;
  const pick = (manifest) => ({
    schemaVersion: manifest.schemaVersion,
    kind: manifest.kind,
    scope: manifest.scope,
    project: manifest.project,
    fingerprint: manifest.fingerprint,
    releasePolicy: manifest.releasePolicy,
    roles: manifest.roles || [],
    ownedFiles: manifest.ownedFiles || []
  });
  return JSON.stringify(pick(a)) === JSON.stringify(pick(b));
}

function roleArtifactsFor(root, role, need, hosts) {
  const artifacts = [{
    path: `contextbase/specialists/${role.id}.md`,
    role: role.id,
    content: renderSpecialistBrief(role, need, path.basename(root)),
    markers: (content) => hasSpecialistMarker(content)
  }];
  const hostTargets = [];
  if (hosts.includes('opencode')) hostTargets.push({ host: 'opencode', path: `.opencode/agents/cb-${role.id}.md` });
  if (hosts.includes('kilo')) hostTargets.push({ host: 'kilo', path: `.kilo/agents/cb-${role.id}.md` });
  if (hosts.includes('claude')) hostTargets.push({ host: 'claude', path: `.claude/agents/cb-${role.id}.md` });
  for (const target of hostTargets) {
    artifacts.push({
      path: target.path,
      role: role.id,
      content: renderHostSubagent(role, need, path.basename(root), target.host),
      markers: (content) => hasSpecialistMarker(content)
    });
  }
  return artifacts;
}

function removeEmptyDir(dir) {
  try {
    if (fs.existsSync(dir) && fs.readdirSync(dir).length === 0) fs.rmdirSync(dir);
  } catch {}
}

function writeReleasedState(root, state) {
  const file = path.join(root, SPECIALISTS_DIR, RELEASED_FILE);
  if (!state || (!state.fingerprint && (!state.roles || !Object.keys(state.roles).length))) {
    if (fs.existsSync(file)) {
      try { fs.unlinkSync(file); } catch {}
    }
    return false;
  }
  const payload = {
    schemaVersion: SPECIALISTS_SCHEMA,
    kind: 'contextbase-specialists-released',
    updatedAt: new Date().toISOString(),
    ...(state.fingerprint ? { fingerprint: state.fingerprint } : {}),
    ...(state.roles && Object.keys(state.roles).length ? { roles: state.roles } : {})
  };
  writeAtomic(file, JSON.stringify(payload, null, 2) + '\n');
  return true;
}
/**
 * Provisiona la cuadrilla temporal segun la necesidad detectada.
 * Idempotente: no reescribe nada si el estado deseado ya esta en disco.
 * Con `auto: true` respeta el retiro manual mientras la necesidad no cambie.
 */
export function provisionSpecialists(projectDir = process.cwd(), options = {}) {
  const root = path.resolve(projectDir);
  if (isHomeDirectory(root)) {
    return { skipped: 'home-directory', changed: false, added: [], kept: [], released: [], conflicts: [], roles: [], filesWritten: [], filesRemoved: [] };
  }
  const detection = detectSpecialistNeeds(root);
  const releasedState = readReleasedState(root);
  let needs = detection.needs;
  if (options.auto && releasedState) {
    needs = needs.filter((need) => !isRoleSuppressed(releasedState, need, detection.fingerprint));
  }

  const prevInfo = readManifestInfo(root);
  const prevManifest = prevInfo.manifest;
  const prevRoles = Array.isArray(prevManifest && prevManifest.roles) ? prevManifest.roles : [];
  const prevIds = new Set(prevRoles.map((role) => role && role.id).filter(Boolean));
  const prevOwnedPaths = new Set(
    (prevManifest && Array.isArray(prevManifest.ownedFiles) ? prevManifest.ownedFiles : []).map((entry) => normalizeRel(entry.path))
  );

  const conflicts = [];
  const desiredEntries = [];
  const activeRoles = [];

  for (const need of needs) {
    const role = SPECIALIST_BY_ID.get(need.id);
    if (!role) continue;
    const artifacts = roleArtifactsFor(root, role, need, detection.hosts);
    let conflict = false;
    for (const artifact of artifacts) {
      const abs = path.join(root, ...artifact.path.split('/'));
      if (fs.existsSync(abs)) {
        const existing = readText(abs, 512 * 1024);
        if (!artifact.markers(existing)) {
          conflicts.push({ path: artifact.path, role: role.id, reason: 'archivo existente sin marca de ContextBase' });
          if (artifact.path === `contextbase/specialists/${role.id}.md`) conflict = true;
          continue;
        }
      }
      desiredEntries.push(artifact);
    }
    if (conflict) continue;
    activeRoles.push({
      id: role.id,
      name: role.name,
      color: role.color,
      focus: role.focus,
      evidence: need.evidence,
      signature: need.signature,
      file: `contextbase/specialists/${role.id}.md`,
      hostFiles: artifacts
        .filter((artifact) => artifact.path !== `contextbase/specialists/${role.id}.md`)
        .map((artifact) => artifact.path)
        .filter((relPath) => !conflicts.some((item) => item.path === relPath))
    });
  }

  const desiredPaths = new Set(desiredEntries.map((entry) => entry.path));
  const planRel = 'contextbase/specialists/plan.md';
  const planAbs = path.join(root, SPECIALISTS_DIR, PLAN_FILE);
  let planConflict = false;
  if (activeRoles.length > 0) {
    if (fs.existsSync(planAbs) && !hasAnyOwnedMarker(readText(planAbs, 512 * 1024))) {
      conflicts.push({ path: planRel, role: null, reason: 'archivo existente sin marca de ContextBase' });
      planConflict = true;
    }
    desiredPaths.add(planRel);
  }

  const filesWritten = [];
  const filesRemoved = [];
  let manifestWritten = false;
  let manifestRemoved = false;

  // 1. Escribir artefactos deseados (solo si cambia el contenido)
  for (const entry of desiredEntries) {
    const abs = path.join(root, ...entry.path.split('/'));
    const existing = fs.existsSync(abs) ? readText(abs, 512 * 1024) : null;
    if (existing === entry.content) continue;
    if (existing !== null && !entry.markers(existing)) {
      conflicts.push({ path: entry.path, role: entry.role, reason: 'archivo existente sin marca de ContextBase' });
      continue;
    }
    writeAtomic(abs, entry.content);
    filesWritten.push(entry.path);
  }
  if (activeRoles.length > 0 && !planConflict) {
    const planContent = renderPlan(detection, activeRoles, conflicts);
    const existing = fs.existsSync(planAbs) ? readText(planAbs, 512 * 1024) : null;
    if (existing !== planContent) {
      writeAtomic(planAbs, planContent);
      if (!filesWritten.includes(planRel)) filesWritten.push(planRel);
    }
  }

  // 2. Retirar artefactos obsoletos: solo archivos con marca de ContextBase
  const obsolete = new Set();
  for (const relPath of prevOwnedPaths) {
    if (!desiredPaths.has(relPath) && isAllowedOwnedPath(relPath)) obsolete.add(relPath);
  }
  for (const found of scanOwnedMarkerFiles(root)) {
    if (!desiredPaths.has(found.path) && isAllowedOwnedPath(found.path)) obsolete.add(found.path);
  }
  const removedRoleIds = new Set();
  for (const relPath of Array.from(obsolete).sort()) {
    const abs = path.join(root, ...relPath.split('/'));
    if (!isInsideRoot(root, abs) || !fs.existsSync(abs)) continue;
    const content = readText(abs, 512 * 1024);
    if (!hasAnyOwnedMarker(content)) continue;
    try {
      fs.unlinkSync(abs);
      filesRemoved.push(relPath);
      const match = content.match(/<!-- CONTEXTBASE:SPECIALIST role=([a-z0-9_-]+)/i);
      if (match) removedRoleIds.add(match[1].toLowerCase());
      else if (/^contextbase\/specialists\/([a-z0-9_-]+)\.md$/i.test(relPath)) removedRoleIds.add(relPath.match(/([a-z0-9_-]+)\.md$/i)[1].toLowerCase());
      else if (/^\.opencode\/agents\/cb-([a-z0-9_-]+)\.md$/i.test(relPath)) removedRoleIds.add(relPath.match(/cb-([a-z0-9_-]+)\.md$/i)[1].toLowerCase());
      else if (/^\.kilo\/agents\/cb-([a-z0-9_-]+)\.md$/i.test(relPath)) removedRoleIds.add(relPath.match(/cb-([a-z0-9_-]+)\.md$/i)[1].toLowerCase());
      else if (/^\.claude\/agents\/cb-([a-z0-9_-]+)\.md$/i.test(relPath)) removedRoleIds.add(relPath.match(/cb-([a-z0-9_-]+)\.md$/i)[1].toLowerCase());
    } catch {}
  }

  const activeIds = activeRoles.map((role) => role.id);

  if (activeRoles.length === 0) {
    // Sin necesidad: retirar manifiesto, plan y directorio vacio
    const manifestAbs = path.join(root, SPECIALISTS_DIR, MANIFEST_FILE);
    if (fs.existsSync(manifestAbs)) {
      try { fs.unlinkSync(manifestAbs); manifestRemoved = true; } catch {}
    }
    removeEmptyDir(path.join(root, SPECIALISTS_DIR));
    const releasedIds = Array.from(new Set([
      ...Array.from(prevIds),
      ...Array.from(removedRoleIds)
    ])).filter((id) => !activeIds.includes(id));
    return {
      changed: filesWritten.length > 0 || filesRemoved.length > 0 || manifestRemoved,
      added: [],
      kept: [],
      released: releasedIds,
      conflicts,
      roles: [],
      fingerprint: detection.fingerprint,
      directory: normalizeRel(SPECIALISTS_DIR),
      filesWritten,
      filesRemoved,
      manifestFile: null,
      planFile: null
    };
  }

  // 3. Construir manifiesto con solo archivos verificados en disco
  const ownedFiles = [];
  for (const entry of desiredEntries) {
    const abs = path.join(root, ...entry.path.split('/'));
    if (!fs.existsSync(abs)) continue;
    const content = readText(abs, 512 * 1024);
    if (!entry.markers(content)) continue;
    ownedFiles.push({ path: entry.path, role: entry.role, sha256: hashText(content) });
  }
  if (!planConflict) {
    const planContent = readText(planAbs, 512 * 1024);
    if (hasAnyOwnedMarker(planContent)) ownedFiles.push({ path: planRel, role: null, sha256: hashText(planContent) });
  }
  ownedFiles.sort((a, b) => a.path.localeCompare(b.path));

  const manifestBase = {
    schemaVersion: SPECIALISTS_SCHEMA,
    kind: 'contextbase-specialists',
    philosophy: PHILOSOPHY,
    scope: 'project-temporary',
    project: detection.project,
    fingerprint: detection.fingerprint,
    releasePolicy: 'Vive solo dentro del proyecto. Se retira solo al desaparecer la necesidad o con: contextbase specialists release. Si se elimina la carpeta del proyecto, la cuadrilla desaparece con ella.',
    roles: activeRoles,
    ownedFiles
  };

  const manifestAbs = path.join(root, SPECIALISTS_DIR, MANIFEST_FILE);
  const outOfSync = !prevManifest
    || prevInfo.corrupt
    || filesWritten.length > 0
    || filesRemoved.length > 0
    || !sameManifest(prevManifest, manifestBase);
  if (outOfSync) {
    const manifest = { ...manifestBase, generatedAt: new Date().toISOString() };
    writeAtomic(manifestAbs, JSON.stringify(manifest, null, 2) + '\n');
    manifestWritten = true;
  }
  // 4. Estado de retiro manual: manual lo limpia; auto poda entradas vencidas
  let releasedStateChanged = false;
  const releasedAbs = path.join(root, SPECIALISTS_DIR, RELEASED_FILE);
  if (!options.auto) {
    if (fs.existsSync(releasedAbs)) {
      try { fs.unlinkSync(releasedAbs); releasedStateChanged = true; } catch {}
    }
  } else if (releasedState) {
    const globalExpired = Boolean(releasedState.fingerprint && releasedState.fingerprint !== detection.fingerprint);
    const nextRoles = {};
    const rolesState = releasedState.roles && typeof releasedState.roles === 'object' ? releasedState.roles : {};
    if (!globalExpired) {
      for (const [roleId, signature] of Object.entries(rolesState)) {
        const need = detection.needs.find((item) => item.id === roleId);
        if (!need) continue;
        if (signature === '*' || signature === need.signature) nextRoles[roleId] = signature;
      }
    }
    const nextFingerprint = releasedState.fingerprint === detection.fingerprint ? releasedState.fingerprint : null;
    const hadSomething = Boolean(releasedState.fingerprint || Object.keys(rolesState).length);
    const hasSomething = Boolean(nextFingerprint || Object.keys(nextRoles).length);
    if (hadSomething !== hasSomething || JSON.stringify(rolesState) !== JSON.stringify(nextRoles) || releasedState.fingerprint !== nextFingerprint) {
      writeReleasedState(root, { fingerprint: nextFingerprint, roles: nextRoles });
      releasedStateChanged = true;
    }
  }

  const added = activeIds.filter((id) => !prevIds.has(id));
  const kept = activeIds.filter((id) => prevIds.has(id));
  const released = Array.from(new Set([
    ...Array.from(prevIds).filter((id) => !activeIds.includes(id)),
    ...Array.from(removedRoleIds).filter((id) => !activeIds.includes(id))
  ]));

  return {
    changed: filesWritten.length > 0 || filesRemoved.length > 0 || manifestWritten || releasedStateChanged,
    added,
    kept,
    released,
    conflicts,
    roles: activeRoles.map((role) => ({ id: role.id, name: role.name, file: role.file })),
    fingerprint: detection.fingerprint,
    directory: normalizeRel(SPECIALISTS_DIR),
    filesWritten,
    filesRemoved,
    manifestFile: normalizeRel(path.join(SPECIALISTS_DIR, MANIFEST_FILE)),
    planFile: planConflict ? null : normalizeRel(path.join(SPECIALISTS_DIR, PLAN_FILE))
  };
}

/**
 * Retira la cuadrilla temporal (completa o un rol puntual).
 * Solo borra archivos con marca de ContextBase; nunca toca archivos del usuario.
 * Registra el retiro para que el latido no re-contrate mientras la necesidad no cambie.
 */
export function releaseSpecialists(projectDir = process.cwd(), options = {}) {
  const root = path.resolve(projectDir);
  const roleFilter = options.role ? String(options.role).trim().toLowerCase() : null;
  const all = !roleFilter;
  if (isHomeDirectory(root)) {
    return { skipped: 'home-directory', released: [], rolesRemoved: [], remaining: [], filesRemoved: [], skippedFiles: [] };
  }
  const detection = detectSpecialistNeeds(root);
  const info = readManifestInfo(root);
  const manifest = info.manifest;
  const candidates = new Map();
  if (manifest && Array.isArray(manifest.ownedFiles)) {
    for (const entry of manifest.ownedFiles) candidates.set(normalizeRel(entry.path), entry.role || null);
  }
  for (const found of scanOwnedMarkerFiles(root)) {
    if (!candidates.has(found.path)) candidates.set(found.path, found.role || null);
  }

  const filesRemoved = [];
  const skippedFiles = [];
  const rolesRemoved = new Set();
  for (const [relPath, roleId] of candidates) {
    if (!all && roleId !== roleFilter) continue;
    if (!isAllowedOwnedPath(relPath)) continue;
    const abs = path.join(root, ...relPath.split('/'));
    if (!isInsideRoot(root, abs) || !fs.existsSync(abs)) continue;
    const content = readText(abs, 512 * 1024);
    if (!hasAnyOwnedMarker(content)) {
      skippedFiles.push({ path: relPath, reason: 'sin marca de ContextBase' });
      continue;
    }
    try {
      fs.unlinkSync(abs);
      filesRemoved.push(relPath);
      if (roleId) rolesRemoved.add(roleId);
    } catch {
      skippedFiles.push({ path: relPath, reason: 'no se pudo eliminar' });
    }
  }

  // released.json: registrar supresion para el latido
  const prevReleased = readReleasedState(root) || {};
  const nextRolesState = { ...(prevReleased.roles && typeof prevReleased.roles === 'object' ? prevReleased.roles : {}) };
  const needByRole = new Map(detection.needs.map((need) => [need.id, need]));
  const manifestRoleById = new Map((manifest && manifest.roles ? manifest.roles : []).map((role) => [role.id, role]));
  if (all) {
    for (const need of detection.needs) nextRolesState[need.id] = need.signature;
  } else {
    const need = needByRole.get(roleFilter);
    const prevRole = manifestRoleById.get(roleFilter);
    nextRolesState[roleFilter] = need ? need.signature : (prevRole && prevRole.signature) || '*';
  }
  writeReleasedState(root, {
    fingerprint: all ? detection.fingerprint : (prevReleased.fingerprint || null),
    roles: nextRolesState
  });

  const planRel = 'contextbase/specialists/plan.md';
  const manifestRel = 'contextbase/specialists/active.json';
  const manifestAbs = path.join(root, SPECIALISTS_DIR, MANIFEST_FILE);
  const planAbs = path.join(root, SPECIALISTS_DIR, PLAN_FILE);

  if (all) {
    if (fs.existsSync(manifestAbs)) {
      try { fs.unlinkSync(manifestAbs); if (!filesRemoved.includes(manifestRel)) filesRemoved.push(manifestRel); } catch {}
    }
    removeEmptyDir(path.join(root, SPECIALISTS_DIR));
    return {
      released: Array.from(rolesRemoved),
      rolesRemoved: Array.from(rolesRemoved),
      remaining: [],
      filesRemoved,
      skippedFiles,
      suppressed: true
    };
  }

  // Retiro parcial: actualizar manifiesto y plan con los roles restantes
  const remainingRoles = (manifest && Array.isArray(manifest.roles) ? manifest.roles : [])
    .filter((role) => role && role.id !== roleFilter);
  const remainingOwned = (manifest && Array.isArray(manifest.ownedFiles) ? manifest.ownedFiles : [])
    .filter((entry) => entry && entry.role !== roleFilter);
  if (remainingRoles.length === 0) {
    if (fs.existsSync(manifestAbs)) {
      try { fs.unlinkSync(manifestAbs); filesRemoved.push(manifestRel); } catch {}
    }
    if (fs.existsSync(planAbs) && hasAnyOwnedMarker(readText(planAbs, 512 * 1024))) {
      try { fs.unlinkSync(planAbs); if (!filesRemoved.includes(planRel)) filesRemoved.push(planRel); } catch {}
    }
    removeEmptyDir(path.join(root, SPECIALISTS_DIR));
    return {
      released: [roleFilter],
      rolesRemoved: [roleFilter],
      remaining: [],
      filesRemoved,
      skippedFiles,
      suppressed: true
    };
  }
  const nextPlan = renderPlan(detection, remainingRoles, []);
  if (!fs.existsSync(planAbs) || hasAnyOwnedMarker(readText(planAbs, 512 * 1024))) writeAtomic(planAbs, nextPlan);
  const planSha = fs.existsSync(planAbs) && hasAnyOwnedMarker(readText(planAbs, 512 * 1024))
    ? hashText(readText(planAbs, 512 * 1024))
    : '';
  const nextOwned = remainingOwned
    .filter((entry) => isAllowedOwnedPath(entry.path))
    .map((entry) => ({ path: normalizeRel(entry.path), role: entry.role || null, sha256: String(entry.sha256 || '') }));
  if (planSha && !nextOwned.some((entry) => entry.path === planRel)) nextOwned.push({ path: planRel, role: null, sha256: planSha });
  else if (planSha) {
    const planEntry = nextOwned.find((entry) => entry.path === planRel);
    if (planEntry) planEntry.sha256 = planSha;
  }
  nextOwned.sort((a, b) => a.path.localeCompare(b.path));
  const nextManifest = {
    ...(manifest || {}),
    schemaVersion: SPECIALISTS_SCHEMA,
    kind: 'contextbase-specialists',
    philosophy: PHILOSOPHY,
    scope: 'project-temporary',
    project: detection.project,
    fingerprint: detection.fingerprint,
    roles: remainingRoles,
    ownedFiles: nextOwned,
    generatedAt: new Date().toISOString()
  };
  writeAtomic(manifestAbs, JSON.stringify(nextManifest, null, 2) + '\n');
  return {
    released: [roleFilter],
    rolesRemoved: [roleFilter],
    remaining: remainingRoles.map((role) => role.id),
    filesRemoved,
    skippedFiles,
    suppressed: true
  };
}

/**
 * Estado combinado para CLI, MCP y digest: activos, detectados y supresion vigente.
 */
export function getSpecialistsStatus(projectDir = process.cwd()) {
  const root = path.resolve(projectDir);
  const detection = detectSpecialistNeeds(root);
  const info = readManifestInfo(root);
  const manifest = info.manifest;
  const active = manifest && Array.isArray(manifest.roles) ? manifest.roles : [];
  return {
    project: detection.project,
    directory: normalizeRel(SPECIALISTS_DIR),
    fingerprint: detection.fingerprint,
    hosts: detection.hosts,
    active: active.map((role) => ({
      id: role.id,
      name: role.name,
      focus: role.focus,
      evidence: role.evidence || [],
      file: role.file || null,
      hostFiles: role.hostFiles || []
    })),
    detected: detection.needs.map((need) => ({
      id: need.id,
      name: need.name,
      focus: need.focus,
      evidence: need.evidence,
      signature: need.signature
    })),
    manifestCorrupt: Boolean(info.corrupt),
    released: readReleasedState(root),
    totals: {
      active: active.length,
      detected: detection.needs.length,
      files: Array.isArray(manifest && manifest.ownedFiles) ? manifest.ownedFiles.length : 0
    }
  };
}

/**
 * Resumen compacto para el digest (null si no hay cuadrilla activa).
 */
export function collectSpecialistsState(projectDir = process.cwd()) {
  try {
    const manifest = readSpecialists(projectDir);
    if (!manifest) return null;
    return {
      fingerprint: manifest.fingerprint || null,
      count: manifest.roles.length,
      roles: manifest.roles.map((role) => ({
        id: role.id,
        name: role.name,
        file: role.file || `contextbase/specialists/${role.id}.md`
      }))
    };
  } catch {
    return null;
  }
}

/**
 * Selecciona de la cuadrilla activa los perfiles relevantes para un conjunto de archivos.
 * Se usa en la Telarana para inyectar especialistas en los subagentes de cada hilo.
 */
export function specialistsForFiles(projectDir, files = [], activeRoles = null) {
  const manifest = activeRoles ? { roles: activeRoles } : readSpecialists(projectDir);
  if (!manifest || !Array.isArray(manifest.roles) || !manifest.roles.length) return [];
  const matched = [];
  for (const role of manifest.roles) {
    const patterns = FILE_PATTERNS[role.id] || [];
    if (!patterns.length) continue;
    if ((files || []).some((file) => patterns.some((pattern) => pattern.test(normalizeRel(file))))) {
      matched.push({
        id: role.id,
        name: role.name,
        color: role.color || null,
        focus: role.focus || (SPECIALIST_BY_ID.get(role.id) && SPECIALIST_BY_ID.get(role.id).focus) || '',
        brief: role.file || `contextbase/specialists/${role.id}.md`
      });
    }
  }
  return matched;
}
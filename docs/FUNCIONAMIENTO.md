# Funcionamiento de ContextBase

## 1. Qué es y qué problema resuelve

ContextBase v3.1.0 es una suite autónoma de memoria persistente, introspección acotada por evidencia, deducción automática de escenarios (`Happy Path` y `Unhappy Path`) y construcción guiada por fases estrictas para agentes de código. Opera de forma automática sobre el agente nativo del host (`build`/`plan`) sin orquestadores externos y con un único comando opcional **`/contextbase [texto libre]`** (CLI: `contextbase do [texto libre]`).

La carpeta `contextbase/` almacena el estado vivo del proyecto; los plugins nativos, hooks, watcher, CLI y servidor MCP mantienen todo sincronizado de forma automática.

## 2. Capas de automatización (OpenCode, Antigravity, Kilo Code, Claude Code)

1. **Autoconfiguración sin duplicación (`src/autoconfig.js`, `src/installer.js`, `src/rules.js`):**
   - Registra el servidor MCP `contextbase` con permisos preaprobados (`contextbase_*`) y el plugin `contextbase-auto.js` bajo el contrato OpenCode v2 `{ id, server, setup }` sin `effect`.
   - Mantiene un único plugin por host (si hay global válido no se crea copia local) y omite `.opencode/rules/contextbase.md` porque OpenCode ya lee `AGENTS.md`.
   - Consolida las skills globales y de proyecto en **1 sola skill** (`contextbase`, que integra la guía EGM), podando `contextbase-egm`, `contextbase-lean` y `contextbase-sdd`. En proyectos con skill global válida también elimina copias locales obsoletas en `.opencode/skills/contextbase`.
   - Registra las rutas autogeneradas (`contextbase/introspect.json`, `contextbase/.cache-index.json`, `contextbase/scenarios/`, `contextbase/blueprints/`) en `.git/info/exclude`.
2. **Introspección REA y escala (`src/introspect.js`):**
   - `getFastProjectIndex` usa `git ls-files` (con fallback acotado por tiempo y caché de 30 s) y clasifica el repositorio en `micro`, `small`, `medium`, `large` o `monorepo`.
   - `introspectProject` extrae puntos de entrada, superficies (`routes`, `cliCommands`, `schemas`, `trustBoundaries`), hotspots y llamadores (`callersOf`), separando explícitamente `examined` y `notExamined`.
3. **Deducción autónoma Happy + Unhappy (`src/scenarios.js`):**
   - En cada prompt real de tarea (`user-prompt`) y en el latido (`autoEnsure`), deduce decisiones técnicas, casos nominales y casos negativos sin esperar confirmación humana, persistiendo en `contextbase/scenarios/latest.json`.
   - `verifyScenarioCoverage` audita riesgos concretos en código (`spawn` sin `.on('error')`, `shell: true`, `JSON.parse(readFileSync(...))` sin `try/catch`, `eval()`) y comprueba pruebas positivas y negativas (`READY`, `NEEDS_UNHAPPY_COVERAGE`, `FIX_RISKS`).
4. **Obra jerárquica multi-dueños por fases estrictas (`src/blueprint.js`):**
   - Crea `owner-*` disjuntos (`ownershipBoundary`) cuando la obra abarca varios subsistemas, directores (`arquitecto`, `ingeniero`, `guardian-calidad`) y cuadrilla contratada solo por necesidad.
   - Bloquea las fases futuras en secuencia estricta (`terreno -> planos -> cimientos -> estructura -> instalaciones -> acabados` en obras medianas/grandes/greenfield; 5 en estándar; 3 en `micro` puntual). Cualquier intento de saltar una fase lanza `CB_PHASE_ORDER`.
   - Permite grabar y verificar contratos `requires`/`ensures`/`invariants` y casos conductuales en `contextbase/blueprints/<id>/contracts.json` sin shell (`shell: false`).
5. **Pipeline atómico y EGM unificado (`src/adapt.js`, `src/egm.js`):**
   - `runAutonomousPipeline` ejecuta en una sola llamada introspección REA, escenarios, plano de obra activo, mapa Lean, memoria relevante y auditoría de cobertura.
   - `egmUnifiedVerify` evalúa en una sola pasada documentación y deriva (si existen docs), auditoría Lean, anti-slop y cobertura Happy+Unhappy, emitiendo `PASS`, `REFIX`, `RERUN` o `FAIL`. Funciona igual en OpenCode y Antigravity incluso en micro-repos sin `docs/`.
6. **Hooks de ciclo de vida y watcher (`src/hooks.js`, `src/watcher.js`):**
   - `session-start` / `compaction` / `user-prompt` / `post-tool` / `session-stop` / `post-commit` refrescan contexto, guardan hitos en `memory.js` (`topic_key: 'auto/recent-changes'`) y pulsan el estado de la Telaraña.

## 3. Archivos generados en `contextbase/`

- `contextbase/fundamentos.md`: arquitectura, reglas, contratos y bloque técnico sincronizado.
- `contextbase/changelog.md`: bitácora con rotación anual automática.
- `contextbase/tasklist.md`: tareas pendientes y completadas.
- `contextbase/componentes.md`: inventario y estado de seguridad.
- `contextbase/baseline.json`: hashes SHA-256 normalizados para el guardia de archivos base.
- `contextbase/memory/entries.jsonl`: memoria estructurada cross-session (BM25 y `needs_review`).
- `contextbase/profile.json` y `contextbase/codebase-map.txt`: perfil adaptativo y mapa de símbolos.
- `contextbase/introspect.json` y `contextbase/.cache-index.json`: evidencia REA y caché de índice.
- `contextbase/scenarios/latest.json`: último conjunto deducido de Happy y Unhappy Paths.
- `contextbase/blueprints/<id>/`: `blueprint.json`, `PLAN.md` y `contracts.json` de cada obra (con puntero `active.json`).
- `contextbase/egm/verdict.json`: último veredicto EGM unificado o documental.
- `contextbase/specialists/`: briefs temporales (`<rol>.md`, `plan.md`, `active.json`, `released.json`).
- `contextbase/strands/`: contexto y runner Python opcional.

## 4. Superficie CLI, MCP y Plugin

- **CLI principal v3.1.0:**
  - `contextbase do [texto libre] [--json]` (enrutador autónomo único; alias `run`)
  - `contextbase blueprint plan|status|gate|advance|contracts|list` (alias `obra`)
  - `contextbase adapt pipeline|capabilities|profile|route|introspect|scenarios|verify|clean`
  - `contextbase introspect [--goal "..."] [--callers <archivo|simbolo>]`
  - `contextbase scenarios [--goal "..."] [--verify]`
  - `contextbase egm unified|review|drift|personas|standards|skills`
  - `contextbase migrate [--dry-run|--apply]`
  - `contextbase memory`, `contextbase lean`, `contextbase debt`, `contextbase sdd`, `contextbase web`, `contextbase specialists`, `contextbase doctor`, `contextbase verify`
- **Servidor MCP (`src/mcp.js`):** 31 tools (se mantiene el contrato exacto), 14 resources (incluye `contextbase://blueprint/active`) y `prompts/list` vacío (`[]`) para no poblar el menú con `/contextbase:contextbase_*` (`prompts/get` responde para `contextbase` y aliases legacy). `contextbase_adapt` incluye `auto`, `profile`, `route`, `introspect`, `scenarios`, `verify`, `blueprint`, `pipeline`, `capabilities`, `clean` y `migrate`.
- **Plugin OpenCode v2 (`contextbase-auto.js`):** registra únicamente el comando `/contextbase`, además de guardia de rutas sensibles, captura de prompt para escenarios y hook de `compaction`.
- **Publicación local sin GitHub Actions:** `scripts/release-github.mjs` ejecuta `npm test`, `verify --rounds 2` y `slop` localmente antes de empaquetar `contextbase.tgz` (sin `shell: true` en Windows).

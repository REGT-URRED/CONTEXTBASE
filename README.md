# ContextBase

Suite autónoma, sin orquestadores externos y sin dependencias (`Zero dependencies` · `Node.js ESM` · `Windows / Linux / macOS` · `MIT`) para proyectos trabajados con agentes de código (OpenCode, Antigravity, Kilo Code, Claude Code, Cursor, Windsurf, Pi, Hermes).

> **Filosofía Central:** *"No es la IA, es quien controla a la IA"*

---

## El problema

Las sesiones con agentes empiezan sin memoria, repiten trabajo, saltan de la base al cierre sin verificar escenarios de error y dependen de orquestadores o plugins superpuestos (`gentle-ai`, `engram`, `beads`, `ponytail`) que duplican reglas y rompen el arranque del host.

## La solución en v3.1.0: automática y con un único comando `/contextbase`

ContextBase opera de forma automática sobre el agente nativo (`build`/`plan` en OpenCode, Antigravity, Kilo Code, Claude Code y otros hosts) sin orquestadores externos y sin llenar el menú de comandos. Si deseas invocarlo a mano, solo existe **`/contextbase [texto libre]`** (en terminal: `contextbase do [texto libre]`), que deduce la intención y el estado real del proyecto sin pedir subcomandos:

1. **Autoconfiguración y un solo punto de verdad (`postinstall` / `autoEnsure` / `contextbase auto`):** registra el servidor MCP `contextbase` (31 tools, 14 resources, 0 prompts visibles en el menú), permisos `contextbase_*` y el plugin `contextbase-auto.js` (`{ id, server, setup }`, sin `effect`) con un único comando `/contextbase`. Poda automáticamente copias duplicadas y skills obsoletas (`contextbase-egm`, `contextbase-lean`, `contextbase-sdd`).
2. **Introspección REA acotada por evidencia (`src/introspect.js`):** índice rápido en una sola pasada (caché de 30 s) que clasifica la escala (`micro`, `small`, `medium`, `large`, `monorepo`), detecta puntos de entrada, superficies (`routes`, `cliCommands`, `schemas`, `trustBoundaries`), hotspots y llamadores (`callersOf`), declarando `examined` y `notExamined` para no asumir código no leído.
3. **Deducción automática de Happy + Unhappy Path (`src/scenarios.js`):** infiere decisiones técnicas, escenarios positivos y escenarios negativos (inputs inválidos, rutas ausentes, traversal, fallos IO/red/timeout, seguridad) y audita riesgos en código y pruebas (`READY`, `NEEDS_UNHAPPY_COVERAGE`, `FIX_RISKS`).
4. **Obra jerárquica multi-dueños por fases estrictas (`src/blueprint.js`):** para proyectos nuevos o multi-módulo, organiza **Dueño(s)** con fronteras de propiedad disjuntas (`ownershipBoundary`), **Directores** (`arquitecto`, `ingeniero`, `guardian-calidad`) y **cuadrilla dinámica** contratada solo según la necesidad. Bloquea saltos de fase con `CB_PHASE_ORDER`:
   - `micro` puntual: `terreno -> construccion -> verificacion-acabados`.
   - `small` estándar: `terreno -> planos -> cimientos -> estructura-instalaciones -> acabados`.
   - `medium`/`large`/`monorepo`/greenfield: `terreno -> planos -> cimientos -> estructura -> instalaciones -> acabados`.
5. **Contratos formales y equivalencia conductual (`src/blueprint.js`):** registra contratos `requires`/`ensures`/`invariants` y casos verificables en `contextbase/blueprints/<id>/contracts.json` (`shell: false`, sin fuga de secretos) para verificar compatibilidad en migraciones y refactors.
6. **Pipeline atómico (`src/adapt.js`):** `contextbase adapt pipeline` (estilo `code-mode`) ejecuta en un paso introspección REA, escenarios Happy+Unhappy, plano de obra activo, mapa Lean, memoria relevante y auditoría de cobertura.
7. **Verificación local sin GitHub Actions (`scripts/release-github.mjs`):** el proyecto no usa workflows de GitHub Actions; toda la puerta de calidad (`npm test`, `verify --rounds 2`, `slop`, `egm unified`, `egm drift`, `guard --check`, `doctor`) corre en local.

---

## Capacidades integradas (sin redundancias)

| Capacidad | Módulo | Comandos CLI | Tool MCP |
| :--- | :--- | :--- | :--- |
| Enrutador autónomo único (`/contextbase`) | `src/adapt.js` | `contextbase do [texto libre]` | `contextbase_adapt` (`auto`) |
| Obra jerárquica, multi-dueños, fases estrictas y contratos conductuales | `src/blueprint.js` | `contextbase blueprint <plan, status, gate, advance, contracts, list>` (alias `obra`) | `contextbase_adapt` (`blueprint`) |
| Pipeline atómico y descubrimiento progresivo | `src/adapt.js` | `contextbase adapt <pipeline, capabilities, profile, route, clean>` | `contextbase_adapt` (`pipeline`, `capabilities`) |
| Introspección REA y escala | `src/introspect.js` | `contextbase introspect [--goal "..."] [--callers <ref>]` | `contextbase_adapt` (`introspect`) |
| Deducción Happy + Unhappy Path y auditoría de cobertura | `src/scenarios.js` | `contextbase scenarios [--goal "..."] [--verify]` | `contextbase_adapt` (`scenarios`, `verify`) |
| Memoria estructurada cross-session (BM25, `topic_key`, `needs_review`) | `src/memory.js` | `contextbase memory <save, search, context, get, update, review, summary, stats>` | `contextbase_memory` |
| Disciplina Lean de 7 escalones, mapa multi-lenguaje y deuda `shortcut:` | `src/lean.js` | `contextbase lean [status, auto, lite, full, ultra, off, map, audit]` y `contextbase debt` | `contextbase_lean` |
| SDD adaptativo (`trivial, standard, complex, parallel`) | `src/sdd.js` | `contextbase sdd <classify, new, status, phase, advance, verify, archive, list>` | `contextbase_sdd` |
| EGM unificado (docs + deriva + Lean + slop + Happy/Unhappy) | `src/egm.js` | `contextbase egm <unified, review, drift, personas, standards, skills>` | `contextbase_egm_review` |
| Revisión thermos, 4R, Judgment-Day, Refuter y fix | `src/review.js` | `contextbase review --mode=thermos,4r,judgment,refute,fix` | `contextbase_review` |
| Red paralela en Telaraña con Árbitro Automático | `src/web.js`, `src/swarm.js` | `contextbase web <start, arbitrate, flow, metrics, weave, collect, stop>` | `contextbase_swarm_*` |
| Cuadrilla temporal de especialistas por evidencia | `src/specialists.js` | `contextbase specialists <status, plan, provision, release>` | `contextbase_specialists` |
| Migración limpia sin orquestadores | `src/adapt.js` | `contextbase migrate [--dry-run, --apply]` | `contextbase_adapt` (`migrate`) |

El servidor MCP mantiene **31 tools** y **14 resources**; `prompts/list` devuelve `[]` para evitar entradas `/contextbase:contextbase_*` redundantes (`prompts/get` sigue disponible para `contextbase` y aliases legacy). Todo queda consolidado en **1 sola skill** (`contextbase`), que incluye también la guía EGM.

El plugin de OpenCode v2 (`contextbase-auto.js`) expone únicamente el comando **`/contextbase`** (en lugar de 11 comandos `/cb-*`), además de guardia de secretos, captura de prompt para escenarios y hook de `compaction`.

---

## Telaraña y Cuadrilla Temporal (`src/web.js`, `src/swarm.js`, `src/specialists.js`)

- **La Presa (`--prey` / `--task`):** `contextbase web start --prey "objetivo" --spiders 3` divide el trabajo en hilos disjuntos (`assignedFiles`) y worktrees `.worktrees/swarm-<run>-w<i>`.
- **Subagentes secuenciales (`subagents.json`):** Explorador de Hilo, Constructor Focalizado y Verificador Local.
- **Árbitro Automático (`contextbase web arbitrate`):** evalúa cada Araña sobre 100 puntos (`PASS`, `REFIX`, `RERUN`, `FAIL`) y escribe `flow.md` y `metrics.json`.
- **Especialistas temporales:** se detectan por manifiestos, dependencias y archivos (no por prosa); se proyectan en `.opencode/agents/cb-<rol>.md`, `.kilo/agents/cb-<rol>.md` o `.claude/agents/cb-<rol>.md` y se retiran con `contextbase specialists release`.
- **Terminales y autogestión:** `contextbase terminals list|close|auto|send` gestiona sesiones propias (`opencode run --session` y `kilo run --session`) con protección del proceso actual.

---

## Instalación y Migración

```bash
# Instalación global desde el release de GitHub (autoconfigura el entorno global)
npm install -g https://github.com/REGT-URRED/CONTEXTBASE/releases/latest/download/contextbase.tgz

# O desde el código fuente
git clone https://github.com/REGT-URRED/CONTEXTBASE.git
cd CONTEXTBASE && npm link && contextbase auto --global
```

Verificación y migración sin orquestadores (sin alterar configuraciones del usuario en modo `--dry-run`):

```bash
contextbase --version
contextbase doctor
contextbase migrate --dry-run
contextbase adapt clean
```

---

## Compatibilidad Automática

| Entorno | Integración |
| :--- | :--- |
| **OpenCode** | `opencode.json` (MCP + `permissions`) + plugin global `contextbase-auto.js` (`{ id, server, setup }`, comando único `/contextbase`) + `AGENTS.md` (sin `.opencode/rules/contextbase.md` duplicado) + 1 skill |
| **Antigravity / Gemini CLI** | `AGENTS.md` + `.gemini/rules/contextbase.md` + hooks `--antigravity` + 1 skill global |
| **Kilo Code** | `kilo.json` + `.kilo/rules/contextbase.md` + `.kilocode/mcp.json` + 1 skill |
| **Claude Code** | `.mcp.json` + `.claude/settings.json` (`SessionStart`, `UserPromptSubmit`, `PreCompact`, `PostToolUse`, `Stop`) + `CLAUDE.md` |
| **Cursor / Windsurf** | `.cursor/mcp.json`, `.cursor/rules/contextbase.mdc`, `.cursorrules`, `.windsurf/mcp.json`, `.windsurfrules` |
| **Pi / Hermes** | Extensión MCP y compactación en `~/.pi` y `~/.hermes` cuando existen |

Detalles de compatibilidad y solución de conflictos en [`docs/COMPATIBILIDAD-OPENCODE.md`](docs/COMPATIBILIDAD-OPENCODE.md) y [`docs/FUNCIONAMIENTO.md`](docs/FUNCIONAMIENTO.md).

---

## Sandbox y Puerta de Calidad Local (sin Actions)

- **Sandbox de contingencia:** `contextbase sandbox run|list|apply|rm` y `--sandbox` en `auto`/`init`.
- **Verificación local antes de publicar (`npm run release:github`):**
  1. `npm test` (suite `node:test`, 0 fallos).
  2. `contextbase verify --rounds 2` (matriz probabilística Happy/Unhappy del Árbitro).
  3. `contextbase slop` (puerta anti-slop sobre el diff).
  4. `contextbase egm unified --target contextbase/fundamentos.md` y `contextbase egm drift --docs docs`.
  5. `contextbase guard --check` y `contextbase doctor`.

Códigos de salida de la CLI: `0` éxito, `1` error de ejecución/compuerta, `2` error de uso.

---

## Arquitectura de Archivos

```
bin/contextbase.js      punto de entrada CLI
src/cli.js              router y comandos principales
src/cli_extra.js        blueprint, introspect, scenarios, adapt, migrate, web/swarm, egm, sandbox
src/blueprint.js        obra jerárquica multi-dueños, fases estrictas y contratos conductuales
src/introspect.js       índice rápido, escala micro..monorepo y fronteras REA (examined/notExamined)
src/scenarios.js        deducción Happy+Unhappy Path y auditoría de riesgos/cobertura
src/adapt.js            perfil universal, enrutamiento, pipeline atómico, limpieza y migración
src/memory.js           memoria estructurada cross-session (JSONL + BM25 + needs_review)
src/lean.js             escalera Lean de 7 escalones, mapa de símbolos, deuda y auditoría
src/sdd.js              flujo SDD adaptativo por complejidad
src/egm.js              EGM unificado (docs + deriva + Lean + slop + Happy/Unhappy)
src/web.js              Telaraña: descomposición de Presa, hidratación y Árbitro Automático
src/swarm.js            worktrees, ramas y sesiones de Arañas
src/specialists.js      cuadrilla temporal de especialistas por evidencia
src/auto.js             latido silencioso, refresco incremental y pulso EGM
src/autoconfig.js       autoconfiguración resiliente y plugin OpenCode v2
src/hooks.js            hooks Git y ciclo de vida (user-prompt, compaction, session-stop)
src/mcp.js              servidor MCP stdio (31 tools, 14 resources, 0 prompts en menú)
src/installer.js        instalación de la skill única contextbase y poda de obsoletas
src/rules.js            inyección del bloque v3.1.0 sin duplicación en .opencode/rules/
src/doctor.js           diagnóstico global y handshake MCP real
scripts/release-github.mjs  verificación local y publicación de contextbase.tgz sin Actions
skills/contextbase/     skill única consolidada (incluye guía EGM unificada)
```

---

## Licencia

MIT

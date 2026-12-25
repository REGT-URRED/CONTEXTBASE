---
name: contextbase
description: Suite autónoma, invisible y sin orquestadores de memoria estructurada, introspección REA, deducción automática de Happy+Unhappy Path, disciplina Lean, SDD adaptativo, EGM unificado, especialistas temporales y Telaraña para OpenCode, Antigravity, Kilo Code, Claude Code, Cursor y Windsurf.
---

# ContextBase v3.0.0: Suite Autónoma Completa (Sin Orquestadores Externos)

> **Filosofía Central:** *"No es la IA, es quien controla a la IA"*

ContextBase opera de forma invisible sobre el agente nativo del host (`build`/`plan` en OpenCode, Antigravity, Kilo Code, Claude Code, Cursor, Windsurf, Pi o Hermes) sin instalar orquestadores externos (`gentle-ai`, `cb-orchestrator`, `engram`, `beads` ni `ponytail`). Escala automáticamente desde micro-proyectos de un archivo hasta monorepos grandes.

## 1. Activación Invisible y Cero-Intervención
- **Auto-configuración (`postinstall`, `autoEnsure`, `contextbase auto`):** configura MCP (`contextbase`, 31 tools), permisos preaprobados (`contextbase_*`) y plugin de ciclo de vida (`contextbase-auto.js`) con un único punto de verdad (sin plugins ni reglas duplicadas).
- **Cada turno, sin invocación manual:** el plugin y los hooks refrescan de forma incremental el índice de escala (`micro|small|medium|large|monorepo`), la introspección REA (`contextbase/introspect.json`) y los escenarios Happy+Unhappy (`contextbase/scenarios/latest.json`), e inyectan el digest compacto antes del razonamiento del agente.
- **Worktrees de Arañas (`.worktrees/swarm-*`):** inyecta `task.md`, `assignedFiles`, `subagents.json` y `refix.md`, bloquea ediciones sobre `forbiddenFiles` y dispara el Árbitro Automático al cerrar.

## 2. Introspección REA y Escala Adaptativa (`contextbase_adapt` / `contextbase introspect`)
- Índice rápido en una sola pasada (`git ls-files` con caché de 30s y fallback acotado con presupuesto de tiempo) que clasifica el tamaño del repositorio (`micro`, `small`, `medium`, `large`, `monorepo`).
- Extrae puntos de entrada, superficies operativas (`routes`, `cliCommands`, `schemas`, `trustBoundaries`), hotspots de dependencias y llamadores (`callersOf`).
- Aplica fronteras explícitas de evidencia **REA** (`examined` / `notExamined`): jamás se asume o inventa contenido no inspeccionado; en repositorios grandes se acota automáticamente al alcance del diff/objetivo.

## 3. Deducción Autónoma de Happy + Unhappy Path (`contextbase scenarios`)
- Deduce automáticamente sin intervención humana:
  - **Decisiones técnicas derivadas de evidencia** (`autoDecisions`: gestor, framework, tests, estilo, límites de riesgo).
  - **Happy Paths** por superficie afectada (entrada válida, contrato esperado, persistencia/salida limpia).
  - **Unhappy Paths** obligatorios (inputs vacíos/malformados, traversal/inyección, errores de red/IO/timeout, concurrencia/locks, estados parciales y degradación).
- **`verifyScenarioCoverage` (`contextbase adapt verify`):** audita el diff y los tests buscando riesgos reales (p. ej. `spawn` sin `.on('error')`, `JSON.parse(readFileSync)` sin `try/catch`, ausencia de pruebas negativas) y emite `READY`, `NEEDS_UNHAPPY_COVERAGE` o `FIX_RISKS`.

## 4. Memoria Estructurada Cross-Session (`contextbase_memory` / `contextbase memory`)
- Reemplazo nativo de Engram basado en `contextbase/memory/entries.jsonl` con búsqueda **BM25**, upsert por `topic_key`, ámbitos `project|personal` y detección automática de obsolescencia (`needs_review`) al cambiar archivos citados.
- Acciones: `save | search | context | get | update | review | summary | stats`. Guardar memoria nunca reemplaza responder completamente al usuario.

## 5. Disciplina Lean de 7 Escalones (`contextbase_lean` / `contextbase lean` / `contextbase debt`)
Antes de escribir código nuevo, recorre en orden:
1. ¿Debe existir?
2. ¿Ya existe en el mapa de reutilización del proyecto (`buildCodebaseMap`)?
3. ¿Lo resuelve la librería estándar?
4. ¿Lo resuelve una capacidad nativa del runtime/plataforma?
5. ¿Ya existe en una dependencia instalada?
6. ¿Cabe en una expresión clara de una línea?
7. Si no, escribe el mínimo código completo con prueba para lógica no trivial.

- Modos: `auto | lite | full | ultra | off`. Nunca recortes validación en fronteras, manejo de errores, seguridad ni accesibilidad.
- Todo atajo deliberado lleva `shortcut: <límite>, <cuándo actualizar>` y se audita con `contextbase debt`.

## 6. SDD Adaptativo, Revisión y EGM Unificado (`contextbase_sdd`, `contextbase_review`, `contextbase_egm_review`)
- Clasifica cada objetivo en `trivial | standard | complex | parallel` y omite burocracia en cambios simples.
- Revisión estructurada: `thermos | 4r | judgment | refute | fix`.
- **EGM Unificado (`action: "unified"`):** combina revisión documental + deriva doc-código + auditoría Lean + anti-slop + cobertura Happy/Unhappy en un único veredicto `PASS | REFIX | RERUN | FAIL`, idéntico en OpenCode, Antigravity y cualquier host (incluso en micro-repos sin `docs/`).

## 7. Telaraña Paralela y Especialistas Temporales (`contextbase web`, `contextbase specialists`)
- **Telaraña (`contextbase web start --prey "<objetivo>" --spiders N`):** divide el trabajo en worktrees e hilos disjuntos (`assignedFiles`), ejecuta cadena secuencial Explorador → Constructor → Verificador y aplica Árbitro Automático (`PASS/REFIX/RERUN/FAIL`) + tejido seguro (`web weave`).
- **Especialistas temporales (`contextbase/specialists/`):** provisionados solo cuando el proyecto los necesita (`frontend`, `backend`, `microservices`, `database`, `devops`, `testing`, `mobile`, `data`, `cli`) y liberables con `contextbase specialists release`.

## 8. Construcción Jerárquica Multi-Dueños por Fases Estrictas (`contextbase blueprint`)
- Cuando un proyecto o cambio es nuevo o abarca múltiples subsistemas, ContextBase actúa como obra organizada: crea **Dueños** con fronteras de propiedad disjuntas (`ownershipBoundary`, estilo `blood`), **Directores** (`arquitecto`, `ingeniero`, `guardian-calidad`) y contrata la **cuadrilla dinámica** estrictamente necesaria.
- Secuencia bloqueada por compuertas (prohibido saltar pasos o mezclar inicio con final; lanzar `CB_PHASE_ORDER` ante saltos):
  - `micro` puntual: `terreno -> construccion -> verificacion-acabados`.
  - `small` estándar: `terreno -> planos -> cimientos -> estructura-instalaciones -> acabados`.
  - `medium`/`large`/`monorepo`/greenfield: `terreno -> planos -> cimientos -> estructura -> instalaciones -> acabados`.
- **Contratos y equivalencia conductual (`requires`/`ensures`):** `blueprint contracts` registra precondiciones, postcondiciones e invariantes (`contextbase/blueprints/<id>/contracts.json`) y verifica que el código y los comandos sigan cumpliendo el contrato sin usar shell.
- **Pipeline atómico (`contextbase adapt pipeline` / MCP `action="pipeline"`):** ejecuta en un solo paso introspección REA, escenarios Happy+Unhappy, plano de obra activo, mapa Lean, memoria relevante y auditoría de cobertura.

## 9. Comandos Rápidos y Migración Limpia
- `contextbase adapt pipeline --goal "<objetivo>"` / `contextbase blueprint plan|status|gate|advance|contracts|list`
- `contextbase adapt capabilities [consulta]` (descubrimiento progresivo sin inflar contexto)
- `contextbase introspect` / `contextbase scenarios --goal "<objetivo>"` / `contextbase adapt verify`
- `contextbase adapt clean` (limpia archivos/reglas duplicadas del proyecto)
- `contextbase migrate --dry-run` / `--apply` (elimina orquestadores legacy, `gentle-ai`, `engram`, `beads`, `ponytail` y restaura `default_agent: "build"`)
- `contextbase verify --rounds 2` y `contextbase doctor`

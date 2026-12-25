---
name: contextbase
description: Suite autónoma automática de un solo comando (/contextbase): memoria estructurada, introspección REA, deducción Happy+Unhappy Path, obra por fases estrictas, disciplina Lean, revisión EGM unificada, especialistas temporales y Telaraña sin orquestadores externos.
---

# ContextBase v3.1.0: Automático y de Comando Único (`/contextbase`)

> **Filosofía Central:** *"No es la IA, es quien controla a la IA"*

ContextBase funciona solo en segundo plano sobre el agente nativo (`build`/`plan` en OpenCode, Antigravity, Kilo Code, Claude Code, Cursor, Windsurf, Pi o Hermes), sin orquestadores externos (`gentle-ai`, `cb-orchestrator`, `engram`, `beads`, `ponytail`) y sin llenar el menú de comandos.

## 1. Un solo comando: `/contextbase [texto libre]`
No necesitas recordar subcomandos ni prompts separados. Al escribir `/contextbase` (o `contextbase do`), el enrutador autónomo (`dispatchAutonomousCommand`) lee la intención y el estado real del proyecto y ejecuta automáticamente lo que corresponde:
- **Sin texto o con un objetivo:** ejecuta el pipeline atómico (`introspectProject` + `deduceScenarios` + obra activa `blueprint` + mapa Lean + memoria + auditoría de cobertura).
- **"verificar / revisar / auditar / calidad / egm / slop / deuda":** ejecuta `egmUnifiedVerify` + `verifyScenarioCoverage` + `scanDebt` + `guard`.
- **"avanzar fase / siguiente fase / aprobar compuerta":** valida y avanza la fase activa sin permitir saltos (`CB_PHASE_ORDER`).
- **"modo lean / lite / full / ultra / auto / off":** cambia el modo Lean y confirma el modo efectivo.
- **"limpiar / redundancia / migrar / diagnosticar":** depura copias duplicadas y muestra el plan de migración en modo `dry-run`.
- **"recordar / memoria / decisiones":** consulta la memoria estructurada BM25.
- **"en paralelo / telaraña / varios módulos":** prepara la Telaraña multi-dueños con hilos disjuntos.

## 2. Operación Invisible en Cada Turno
- **Auto-configuración:** registra MCP (`contextbase`, 31 tools, 14 resources, 0 prompts redundantes), permisos `contextbase_*` y plugin `contextbase-auto.js` (`{ id, server, setup }`, sin `effect`).
- **Poda automática:** elimina skills obsoletas (`contextbase-egm`, `contextbase-lean`, `contextbase-sdd`), `.opencode/rules/contextbase.md` y copias locales duplicadas.
- **Worktrees de Arañas (`.worktrees/swarm-*`):** inyecta `task.md`, `assignedFiles`, `subagents.json` y `refix.md`, aísla `forbiddenFiles` y dispara el Árbitro Automático (`PASS/REFIX/RERUN/FAIL`).

## 3. Introspección REA, Happy + Unhappy Path y Fases Estrictas
- **Evidencia REA (`src/introspect.js`):** clasifica escala (`micro|small|medium|large|monorepo`), entry points, superficies (`routes`, `cliCommands`, `schemas`, `trustBoundaries`), `hotspots`, `callersOf` y fronteras explícitas `examined`/`notExamined`.
- **Happy + Unhappy Path (`src/scenarios.js`):** deduce decisiones técnicas y casos positivos y negativos (inputs vacíos/inválidos, traversal, fallos IO/red/timeout, seguridad) y audita riesgos (`READY`, `NEEDS_UNHAPPY_COVERAGE`, `FIX_RISKS`).
- **Obra jerárquica (`src/blueprint.js`):** Dueño(s) con `ownershipBoundary` disjunto, Directores (`arquitecto`, `ingeniero`, `guardian-calidad`) y cuadrilla dinámica. Secuencia estricta bloqueada con `CB_PHASE_ORDER`:
  - `micro` puntual: `terreno -> construccion -> verificacion-acabados`.
  - `small` estándar: `terreno -> planos -> cimientos -> estructura-instalaciones -> acabados`.
  - `medium`/`large`/`monorepo`/greenfield: `terreno -> planos -> cimientos -> estructura -> instalaciones -> acabados`.
- **Contratos conductuales (`requires`/`ensures`):** registrados en `contextbase/blueprints/<id>/contracts.json` y verificados con `shell: false`.

## 4. Memoria Estructurada, Disciplina Lean y Especialistas
- **Memoria (`src/memory.js`):** `entries.jsonl` con BM25, `topic_key` upsert, ámbitos `project|personal` y detección `needs_review`. Guardar memoria nunca reemplaza responder al usuario.
- **Escalera Lean de 7 escalones (`src/lean.js`):** (1) debe existir? (2) ya existe en el mapa? (3) stdlib? (4) nativo? (5) dep instalada? (6) una línea clara? (7) mínimo código completo con prueba. No recortar validación, errores, seguridad ni accesibilidad. Atajos deliberados llevan `shortcut: <límite>, <cuándo actualizar>`.
- **Especialistas temporales (`src/specialists.js`):** se provisionan por evidencia en `contextbase/specialists/` y se retiran con `contextbase specialists release`.

## 5. Revisión Adversarial Unificada EGM (`src/egm.js`)
> El autor no se revisa a sí mismo: un cambio se cierra cuando el motor determinista reúne evidencia sobre documentación, código y escenarios y llega a `PASS`.

Flujo: `egm unified / review -> corregir blocker, major, riesgos y huecos unhappy -> volver a correr -> PASS`.
- **`unified` (`contextbase egm unified`):** evalúa en una sola pasada documentación y deriva (si existen docs; no falla falsamente en micro-repos sin `docs/`), auditoría Lean, anti-slop y `verifyScenarioCoverage`.
- **`PASS`:** sin blockers, majors, riesgos críticos ni huecos Unhappy.
- **`REFIX`:** quedan majors, hallazgos Lean/slop o falta cobertura Unhappy; corregir y repetir.
- **`RERUN`:** hallazgo recurrente o paso incompleto; revisar causa raíz y repetir.
- **`FAIL`:** existe blocker (contradicción doc-código o riesgo severo); detener cierre hasta resolver con evidencia.
- **Regla de evidencia y ojos frescos:** el veredicto persiste en `contextbase/egm/verdict.json` y el digest lo refleja. Para revisar sin sesgo del hilo actual, usa una Araña aislada (`contextbase web start --prey "<objetivo>"`).

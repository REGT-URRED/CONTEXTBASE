# Instrucciones para Agentes de Código

<!-- CONTEXTBASE:START -->
<!-- CONTEXTBASE:v3.1.0 -->
## ContextBase: Suite Autónoma Completa (Sin Orquestadores Externos)
> **Filosofía Central:** *"No es la IA, es quien controla a la IA"*

Protocolo autónomo, invisible y neutral al host (OpenCode, Antigravity, Kilo, Claude, Cursor, Windsurf, Pi, Hermes):
1. **Inicio automático, comando único `/contextbase` y entrega garantizada:** Opera automáticamente sobre el agente nativo (`build`/`plan`), sin orquestadores externos; cuando el usuario lo invoque manualmente usa el único comando `/contextbase [objetivo opcional]` (`contextbase_adapt` con `action: "auto"`). En worktrees `.worktrees/swarm-*`, lee `contextbase/.spider-context.json`, `task.md` y `subagents.json`. Guardar memoria nunca reemplaza responder completamente al usuario.
2. **Introspección REA y Escenarios (Happy + Unhappy):** Basa toda decisión en evidencia verificada (`examined`/`notExamined`, nunca supongas código no leído). Antes de implementar, deduce y cubre tanto el **Happy Path** como los **Unhappy Paths** (inputs inválidos, fallos IO/red, seguridad, bordes y recuperación) con pruebas acordes al tamaño del proyecto (`contextbase_adapt`).
3. **Construcción por Fases Estrictas y Pipeline Atómico (`contextbase_adapt`):** En obras nuevas o multi-módulo usa `pipeline` y respeta la secuencia `terreno -> planos -> cimientos -> estructura -> instalaciones -> acabados` (`contextbase blueprint`). Nunca mezcles fases ni saltes pasos sin aprobar compuerta (`CB_PHASE_ORDER`).
4. **Disciplina Lean (7 escalones, `contextbase_lean`):** Antes de crear código recorre: (1) debe existir? (2) ya existe en el mapa? (3) stdlib? (4) capacidad nativa? (5) dep instalada? (6) una línea clara? (7) mínimo código completo con prueba. Nunca recortes validación en fronteras, manejo de errores, seguridad ni accesibilidad. Atajos deliberados llevan `shortcut: <límite>, <cuándo actualizar>`.
5. **Adaptabilidad, Especialistas y Telaraña:** Ajusta rigor al tamaño y complejidad (`trivial|standard|complex|parallel` con `contextbase_sdd`). Para trabajo multi-módulo en paralelo usa la Telaraña (`contextbase web start --prey "<objetivo>" --spiders N`) con hilos disjuntos y Árbitro Automático. Usa especialistas temporales solo cuando existan en `contextbase/specialists/`.
6. **Verificación unificada con evidencia:** Antes de cerrar cambios no triviales valida con `contextbase_egm_review` (`unified`), `contextbase_slop` y `contextbase_review`. No agregues atribución de IA en commits.
7. **Cierre, seguridad e idioma:** Registra cambios en `contextbase/changelog.md` (`contextbase_log`), decisiones duraderas en `contextbase_memory` (`topic_key`), tareas en `contextbase/tasklist.md` (`contextbase_task`), arquitectura en `contextbase/fundamentos.md` (`contextbase_sync`) y dependencias en `contextbase/componentes.md` (`contextbase_audit`). Jamás leas ni modifiques secretos (`.env`, `*.key`, `*.pem`, `credentials.json`). Toda salida y documentación va estrictamente en **español**.
<!-- CONTEXTBASE:END -->

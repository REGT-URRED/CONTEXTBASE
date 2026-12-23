# Instrucciones para Agentes de Código

<!-- CONTEXTBASE:START -->
<!-- CONTEXTBASE:v2.0.0 -->
## ContextBase: Memoria Estructurada, Disciplina Lean, SDD Adaptativo y Telaraña
> **Filosofía Central:** *"No es la IA, es quien controla a la IA"*

Protocolo autónomo obligatorio para cualquier agente (OpenCode, Kilo, Claude, Cursor, Windsurf, Gemini, Pi, Hermes):
1. **Inicio automático y garantía de entrega:** Al iniciar sesión o turno, consulta `contextbase_context` y `contextbase_memory` (action `context`). Si estás en un worktree `.worktrees/swarm-*`, lee `contextbase/.spider-context.json`, `task.md` y `subagents.json`. Guardar memoria nunca reemplaza responder al usuario: entrega siempre la respuesta completa al final.
2. **Disciplina Lean (7 escalones, `contextbase_lean`):** Antes de escribir código, recorre en orden: (1) debe existir? (2) ya existe en el mapa de reutilización? (3) librería estándar? (4) capacidad nativa? (5) dependencia instalada? (6) una línea clara? (7) mínimo código completo con prueba para lógica no trivial. Nunca recortes validación en fronteras, manejo de errores, seguridad ni accesibilidad. Atajos deliberados llevan `shortcut: <límite>, <cuándo actualizar>`.
3. **Adaptabilidad por complejidad (`contextbase_adapt`, `contextbase_sdd`):** Clasifica cada tarea (`trivial|standard|complex|parallel`). En cambios paralelos o multi-módulo lanza la Telaraña (`contextbase web start --prey "<objetivo>" --spiders N`) con hilos disjuntos y Árbitro Automático (`PASS/REFIX/RERUN/FAIL`). Usa los especialistas temporales provisionados en `contextbase/specialists/`.
4. **Verificación con evidencia:** Antes de cerrar cambios no triviales, valida con `contextbase_slop`, `contextbase_review` (thermos/4R/judgment/refute) y `contextbase_egm_review` cuando aplique. No agregues atribución de IA en commits.
5. **Cierre automático y seguridad:** Registra cambios en `contextbase/changelog.md` (`contextbase_log`), decisiones duraderas en `contextbase_memory` (con `topic_key`), tareas en `contextbase/tasklist.md` (`contextbase_task`), arquitectura en `contextbase/fundamentos.md` (`contextbase_sync`) y dependencias en `contextbase/componentes.md` (`contextbase_audit`). No leas ni modifiques secretos (`.env`, `*.key`, `*.pem`, `credentials.json`).
6. **Idioma:** Toda salida, bitácora y documentación debe mantenerse estrictamente en **español**.
<!-- CONTEXTBASE:END -->

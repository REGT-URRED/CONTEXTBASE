---
name: contextbase-egm
description: Revisión adversarial determinista unificada con el modelo Elephant-Goldfish (PASS/REFIX/RERUN/FAIL) sobre documentos, código, deriva doc-código y cobertura Happy+Unhappy Path en cualquier host (OpenCode, Antigravity, Kilo, Claude Code).
---

# ContextBase EGM v3.0.0: Verificación Adversarial Unificada

> **Filosofía:** el autor no se revisa a sí mismo. Un cambio no está listo porque "se ve bien": está listo cuando el motor determinista reúne evidencia sobre documentación, código y escenarios (Happy + Unhappy) y alcanza `PASS`.

El motor determinista vive en `src/egm.js` y opera de manera **idéntica y neutral al host** tanto en OpenCode como en Antigravity, Kilo Code o Claude Code, sin cruzar funcionalidades ni depender de subagentes propietarios.

## Cuándo usar EGM

- **Verificación unificada antes de cerrar cualquier tarea (`action: "unified"`):** funciona tanto en repositorios grandes con `docs/` como en micro-proyectos de un solo archivo sin documentación formal.
- **Antes de implementar un diseño:** revisa el documento (`action: "review"`) primero y el código después.
- **Cuando el digest muestre un veredicto EGM distinto de `PASS`:** corrige todos los `blocker` y `major` hasta cerrar en `PASS`.
- **Control de deriva doc-código (`action: "drift"`):** valida que los documentos reflejan los módulos, comandos y contratos reales del código.

## Flujo Unificado (Docs + Código + Happy/Unhappy)

```
egm unified / review -> corregir blockers, riesgos y huecos unhappy -> repetir -> PASS
```

La acción `unified` evalúa en una sola pasada determinista:
1. **Documentos y deriva** (si existen `contextbase/fundamentos.md` o `docs/`): verifica estándares, afirmaciones y deriva doc-código; si el proyecto no tiene docs (micro-repo), no falla falsamente y lo deja trazado como no aplicable.
2. **Auditoría estática Lean y Anti-Slop** sobre el diff/código activo.
3. **Cobertura de escenarios Happy + Unhappy (`verifyScenarioCoverage`):** detecta riesgos críticos en código (procesos sin manejo de error, lecturas JSON sin resguardo, ausencia de pruebas negativas) y exige cobertura antes de aprobar.

### Máquina de estados del veredicto

| Veredicto | Significado | Acción |
| --- | --- | --- |
| `PASS` | Sin blockers, sin majors, sin riesgos críticos abiertos y cobertura lista. | Cerrar la tarea y registrar evidencia. |
| `REFIX` | Quedan `major`, hallazgos Lean/Slop o cobertura Unhappy insuficiente. | Corregir y volver a ejecutar. |
| `RERUN` | Churn (hallazgo recurrente) o paso incompleto. | Revisar la causa raíz y re-ejecutar. |
| `FAIL` | Existe `blocker`: contradicción doc-código o riesgo severo sin mitigar. | Detener cierre hasta resolver con evidencia. |

## Regla de Evidencia y Ojos Frescos

- Ningún hallazgo se cierra en silencio: cada `blocker` o `major` se corrige o se descarta citando ruta, línea o comando verificable.
- El resultado se persiste en `contextbase/egm/verdict.json` y se refleja automáticamente en el digest de sesión.
- Para revisión con ojos frescos sin sesgo del hilo actual, usa una Araña aislada (`contextbase web start --prey "<objetivo>"`) o un subagente limpio que reciba solo el diff/documento y el estándar.

## Herramienta MCP `contextbase_egm_review` y CLI

| Acción | Qué devuelve |
| --- | --- |
| `unified` | Veredicto integral `PASS/REFIX/RERUN/FAIL` combinando docs/drift (si existen), Lean, slop y cobertura Happy+Unhappy. |
| `review` | Hallazgos por severidad y veredicto del documento objetivo. |
| `drift` | Diferencias entre lo que dice la documentación y lo que existe en el código. |
| `personas` | Las 10 personas revisoras con su misión y estándar. |
| `standards` | Los 5 estándares de documento aplicables. |
| `skills` | Los 7 flujos del modelo y cuándo se usa cada uno. |

```bash
# Verificación unificada (docs + código + Happy/Unhappy)
contextbase egm unified

# Revisión documental puntual y deriva
contextbase egm review --target contextbase/fundamentos.md
contextbase egm drift --docs docs
```

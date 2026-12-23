---
name: contextbase-sdd
description: Flujo SDD adaptativo, memoria estructurada cross-session (reemplazo de Engram), revisión 4R/Judgment-Day + Refuter y adaptabilidad universal para cualquier proyecto o problema.
---

# ContextBase SDD, Memoria Estructurada y Adaptabilidad Universal

Reemplaza por completo flujos externos de especificaciones, memoria y revisión con un único motor determinista cero-dependencias.

## Memoria estructurada (`contextbase_memory`)

- Almacenamiento compartido en `contextbase/memory/entries.jsonl` (alcance `project`) y personal en `~/.contextbase/memory/entries.jsonl` (alcance `personal`).
- Búsqueda BM25 determinista con detección automática de obsolescencia (`needs_review`) si los archivos referenciados cambian o se eliminan.
- Usa `topic_key` estable para actualizar decisiones evolutivas sin duplicarlas.
- **Garantía de entrega:** guardar memoria nunca reemplaza la respuesta al usuario; entrega siempre el resultado completo en tu mensaje final.

## Adaptabilidad por complejidad (`contextbase_adapt` + `contextbase_sdd`)

| Complejidad | Fases activadas | Cuándo |
| --- | --- | --- |
| `trivial` | `apply -> verify` | Ajustes puntuales, typos, cambios de una línea |
| `standard` | `spec -> tasks -> apply -> verify` | Cambios cotidianos en un módulo |
| `complex` | `explore -> propose -> spec -> design -> tasks -> apply -> verify -> archive` | Arquitectura, migraciones o sistemas nuevos |
| `parallel` | Ciclo completo + Telaraña (`spiders: 2..4`) | Objetivos multi-módulo en paralelo |

## Revisión adversarial (`contextbase_review`)

- `prepare` (thermos): 2 revisores en paralelo (seguridad y calidad).
- `4r`: 4 lentes (`R1` Riesgo, `R2` Legibilidad/Lean, `R3` Confiabilidad, `R4` Resiliencia).
- `judgment`: 2 jueces ciegos independientes.
- `refute`: valida hallazgos severos (`corroborated|refuted|inconclusive`) antes de tocar código.
- `fix`: corrección quirúrgica limitada a hallazgos corroborados.

## Comandos principales

- `contextbase adapt profile|route "<objetivo>"`
- `contextbase memory save|search|context|get|update|review|summary|stats`
- `contextbase sdd classify|new|status|phase|advance|verify|archive|list`
- `contextbase review --mode=thermos|4r|judgment|refute|fix`
- `contextbase migrate --dry-run` (plan de migración reversible desde Gentle-AI y Ponytail)

---
name: contextbase-lean
description: Disciplina minimalista de 7 escalones (reemplazo nativo de Ponytail): reutilización con mapa de símbolos, modos auto|lite|full|ultra|off, libro de deuda shortcut y auditoría estática determinista.
---

# ContextBase Lean: el mejor código es el que no se escribe

Disciplina de ingeniería minimalista integrada de fábrica en ContextBase. No añade dependencias y no recorta validación, manejo de errores, seguridad, accesibilidad ni pruebas.

## Escalera de decisión (7 escalones)

Detente en el primer escalón que resuelva el problema completo:

1. **¿Debe existir?** Omite funciones, opciones y flexibilidad que nadie pidió y dilo en una línea.
2. **¿Ya existe en el código?** Consulta primero `contextbase lean map` (o el bloque `Mapa de reutilizacion` del digest).
3. **¿Lo resuelve la librería estándar?** Úsala antes de escribir un helper nuevo.
4. **¿Lo cubre una capacidad nativa de la plataforma?** Úsala antes de añadir librerías.
5. **¿Lo cubre una dependencia ya instalada?** No agregues paquetes nuevos por pocas líneas.
6. **¿Cabe en una línea clara?** Una línea legible gana sobre un bloque innecesario.
7. **Solo entonces escribe el mínimo código completo:** incluye callers, pruebas para lógica no trivial y documentación mínima del porqué.

## Modos disponibles

| Modo | Comportamiento |
| --- | --- |
| `auto` | Defecto adaptativo: resuelve `full` o `ultra` según señales de sobre-ingeniería y especialistas activos. |
| `lite` | Implementa lo pedido y señala en una línea si existe una opción más simple. |
| `full` | Aplica la escalera completa en cada cambio. |
| `ultra` | Cuestiona requisitos no justificados antes de escribir código. |
| `off` | Desactiva la inyección Lean temporalmente. |

## Comandos y tool MCP

- `contextbase lean status|auto|lite|full|ultra|off|default <modo>`
- `contextbase lean map [--budget 1800] [--save]`
- `contextbase debt [--marker=shortcut] [--save]`
- `contextbase lean audit [--scope=repo|diff] [--json]`
- MCP: `contextbase_lean` (`action: status|set|map|debt|audit|instructions`)

## Libro de deuda técnica

Todo atajo con límite conocido lleva un comentario con límite y disparador de revisión:

```js
// shortcut: regex en vez de AST, actualizar a parser si el lenguaje crece
```

Los marcadores sin criterio de actualización se reportan como `no-trigger` en `contextbase debt`.

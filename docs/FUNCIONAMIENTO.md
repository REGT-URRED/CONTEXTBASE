# Funcionamiento de ContextBase

## 1. Qué es y qué problema resuelve

ContextBase es una memoria técnica persistente y automática para agentes de código. Mantiene en el
repositorio el contexto que normalmente se pierde entre sesiones: arquitectura, decisiones,
cambios realizados, tareas pendientes, inventario de componentes y estado de seguridad.

El proyecto es Node.js ESM y no tiene dependencias externas. La carpeta `contextbase/` es la
fuente de verdad; los plugins nativos, hooks, el watcher en segundo plano, la CLI y el servidor
MCP la crean, la leen, la sincronizan y la protegen sin intervención manual.

## 2. Arquitectura de automatización total (OpenCode, Kilo Code, Claude Code, Cursor)

ContextBase no espera a que el usuario o el agente recuerden ejecutar comandos manuales. Opera a
través de cinco capas coordinadas:

1. **Autoconfiguración de entorno (`src/autoconfig.js` y `postinstall`):**
   - Al instalar el paquete (`npm install -g` o `contextbase auto --global`), se instalan la
     skill y el plugin `contextbase-auto.js` en los directorios globales (`~/.config/opencode`,
     `~/.config/kilo`, `~/.agents/skills`, `~/.gemini/config/skills`, `~/.claude/skills`) y se
     registra el servidor MCP con permisos preaprobados (`"contextbase_*": "allow"`).
   - A nivel de proyecto, `autoConfigureProject` genera o actualiza `kilo.json`, `opencode.json`,
     `.mcp.json`, `.opencode/plugins/contextbase-auto.js`, `.kilo/plugins/contextbase-auto.js` y
     `.kilo/rules/contextbase.md`, y los registra en `.git/info/exclude` para no ensuciar `git status`.
2. **Plugin nativo de ciclo de vida para OpenCode y Kilo (`contextbase-auto.js`):**
   - **Al iniciar sesión (`session.created` / arranque):** Ejecuta `hook-run session-start`,
     que garantiza la existencia de `contextbase/` (`autoEnsure`) sin intervención del usuario.
   - **Transformación automática del sistema (`experimental.chat.system.transform`):** Inyecta
     el digest actualizado del proyecto dentro del prompt del sistema antes de cada turno.
   - **Seguimiento de herramientas (`tool.execute.after`):** Registra cada archivo editado con
     `edit`, `write`, `patch`, `apply_patch` o `bash`, y sincroniza los ítems de `todowrite`
     directamente hacia `contextbase/tasklist.md`.
   - **Cierre automático de turno (`session.idle` y `stop`):** Cuando el agente termina de
     responder tras haber modificado archivos, ejecuta `hook-run session-stop` para actualizar
     `contextbase/changelog.md`, `contextbase/fundamentos.md`, `contextbase/tasklist.md` y
     `contextbase/strands/` automáticamente.
3. **Hooks nativos para Claude Code (`.claude/settings.json`):**
   - Configura `SessionStart` (`hook-run session-start`), `PostToolUse` (`hook-run post-tool`)
     y `Stop` (`hook-run session-stop`), logrando el mismo ciclo automático en Claude Code.
4. **Servidor MCP enriquecido con instrucciones vivas, Resources, Prompts y Watcher (`src/mcp.js`):**
   - Al recibir `initialize`, devuelve dentro de `result.instructions` el digest vivo del
     proyecto junto con la directiva automática para el modelo.
   - Expone `resources/list` y `resources/read` (`contextbase://digest`, `contextbase://state`,
     `contextbase://fundamentos`, `contextbase://changelog`, `contextbase://tasklist`,
     `contextbase://componentes`, `contextbase://strands/context`) y `prompts/list` / `prompts/get`.
   - Mantiene activo `startWatcher` durante toda la vida de la conexión MCP.
5. **Observador en tiempo real y Hooks Git (`src/watcher.js` y `src/hooks.js`):**
   - `syncWorkspaceChanges` detecta archivos modificados en el árbol de trabajo, consolida la
     entrada `[auto]` del día en `changelog.md`, extrae nuevos `TODO`/`FIXME` hacia `tasklist.md`,
     actualiza `fundamentos.md`, regenera `componentes.md` si cambió algún manifiesto y refresca
     `contextbase/strands/`.
   - Los hooks Git `post-commit`, `post-merge` y `post-checkout` se instalan automáticamente
     cuando existe `.git/`.

## 3. Archivos que crea y mantiene

- `contextbase/fundamentos.md`: objetivo, reglas de desarrollo, arquitectura y bloque técnico sincronizado.
- `contextbase/changelog.md`: bitácora con fecha y rotación automática a `changelog-AAAA.md`.
- `contextbase/tasklist.md`: tareas pendientes `[ ]` y completadas `[x]`.
- `contextbase/componentes.md`: inventario de componentes, frescura de versiones y brechas de seguridad.
- `contextbase/baseline.json`: hashes SHA-256 y fechas de modificación de los archivos protegidos.
- `contextbase/strands/`: contexto Python (`context.json`, `project_context.py`, `strands_config.py`, `tasks.py`, `strands_runner.py`, `README.md`).
- `opencode.json` y `.opencode/plugins/contextbase-auto.js`: configuración MCP, permisos y plugin automático para OpenCode.
- `kilo.json`, `.kilo/rules/contextbase.md` y `.kilo/plugins/contextbase-auto.js`: configuración MCP, permisos, reglas y plugin automático para Kilo Code.
- `.mcp.json`: configuración MCP estándar para Claude Code y clientes compatibles.

- `contextbase/specialists/`: cuadrilla temporal de especialistas provisionada segun la necesidad real del proyecto (`active.json`, `plan.md`, `<rol>.md` y `released.json` si se retiro).
- `.opencode/agents/cb-<rol>.md`: proyeccion de cada especialista activo como subagente real de OpenCode dentro del proyecto (se retira con la cuadrilla).
- `.kilo/agents/cb-<rol>.md`: proyeccion equivalente para Kilo Code (verificado con `kilo agent list` y `kilo debug agent`).
- `.claude/agents/cb-<rol>.md`: proyeccion para Claude Code con frontmatter `name`/`description` (contrato documentado de subagentes).
- En hosts sin contrato nativo (Cursor, Windsurf, Codex, Gemini, Cline, Continue, Aider, Copilot, Goose, Amp, Pi, Hermes, etc.) la cuadrilla se consume desde los briefs canonicos, el digest inyectado por plugin/MCP/hooks, la Skill y `subagents.json` en la Telarana; nunca se escribe configuracion global.

## 4. Comandos de automatización y diagnóstico

- `contextbase auto` (o `contextbase setup`): repara o instala toda la configuración automática local y global (`--global`), y opcionalmente lanza el demonio observador (`--watch`).
- `contextbase watch [start|stop|status]`: gestiona el demonio observador en segundo plano.
- `contextbase hook-run <session-start|post-tool|session-stop|post-commit>`: endpoint invocado automáticamente por los plugins y hooks.
- `contextbase status --check`: devuelve código 1 ante brechas `critical`/`high`, informe vencido, reglas desactualizadas o deriva del guardia.
- `contextbase specialists status|plan|provision|release [--role <rol>] [--json]`: cuadrilla temporal de especialistas. `plan` solo detecta necesidades; `provision` aplica; `release` retira la cuadrilla (o un rol) y evita que el latido la re-contrate mientras la necesidad no cambie. El latido (`autoEnsure`, `init`, `web start`) provisiona y poda automaticamente, y los subagentes de la Telarana reciben los perfiles relevantes de su hilo.
- `contextbase memory save|search|context|get|update|review|summary|stats`: memoria estructurada cross-session en `contextbase/memory/entries.jsonl` (y `~/.contextbase/memory/entries.jsonl` para alcance personal).
- `contextbase lean [status|auto|lite|full|ultra|off|default <modo>|map|audit]` y `contextbase debt`: disciplina minimalista de 7 escalones, mapa multi-lenguaje (`contextbase/codebase-map.txt`), libro de deuda `shortcut:` y auditoría estática.
- `contextbase sdd classify|new|status|phase|advance|verify|archive|list`: flujo SDD adaptativo en `contextbase/changes/`.
- `contextbase adapt profile|route "<objetivo>"` y `contextbase migrate [--dry-run|--apply]`: perfil automático (`contextbase/profile.json`), enrutamiento y migración reversible desde Gentle-AI y Ponytail.

## 5. Plataforma v2.0.0: MCP, skills y hooks de compactación

- **Servidor MCP (`src/mcp.js`):** 31 tools (incluye `contextbase_memory`, `contextbase_lean`, `contextbase_sdd`, `contextbase_adapt` y `contextbase_specialists`), 13 resources y 3 prompts.
- **Plugin OpenCode v2 (`contextbase-auto.js`):** contrato `{ id, server, setup }` sin `effect`, hook de `compaction`, guardia de rutas sensibles (`.env`, `*.key`, `*.pem`, `.ssh`, `credentials.json`, `secrets/`) y comandos `/cb`, `/cb-lean`, `/cb-memory`, `/cb-sdd`, `/cb-review`, `/cb-audit`, `/cb-debt`, `/cb-web` y `/cb-doctor`.
- **Hooks multi-host:** Claude Code añade `UserPromptSubmit` y `PreCompact`; Pi Coding Agent añade `session_before_compact`.
- **Skills globales:** `contextbase`, `contextbase-egm`, `contextbase-lean` y `contextbase-sdd`.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const CONTEXTBASE_VERSION = (() => {
  try { return JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version || '0.0.0'; } catch { return '0.0.0'; }
})();

export const CONTEXTBASE_RULE_BLOCK = `<!-- CONTEXTBASE:START -->
<!-- CONTEXTBASE:v${CONTEXTBASE_VERSION} -->
## ContextBase: Suite Autónoma Completa (Sin Orquestadores Externos)
> **Filosofía Central:** *"No es la IA, es quien controla a la IA"*

Protocolo autónomo, invisible y neutral al host (OpenCode, Antigravity, Kilo, Claude, Cursor, Windsurf, Pi, Hermes):
1. **Inicio automático, comando único \`/contextbase\` y entrega garantizada:** Opera automáticamente sobre el agente nativo (\`build\`/\`plan\`), sin orquestadores externos; cuando el usuario lo invoque manualmente usa el único comando \`/contextbase [objetivo opcional]\` (\`contextbase_adapt\` con \`action: "auto"\`). En worktrees \`.worktrees/swarm-*\`, lee \`contextbase/.spider-context.json\`, \`task.md\` y \`subagents.json\`. Guardar memoria nunca reemplaza responder completamente al usuario.
2. **Introspección REA y Escenarios (Happy + Unhappy):** Basa toda decisión en evidencia verificada (\`examined\`/\`notExamined\`, nunca supongas código no leído). Antes de implementar, deduce y cubre tanto el **Happy Path** como los **Unhappy Paths** (inputs inválidos, fallos IO/red, seguridad, bordes y recuperación) con pruebas acordes al tamaño del proyecto (\`contextbase_adapt\`).
3. **Construcción por Fases Estrictas y Pipeline Atómico (\`contextbase_adapt\`):** En obras nuevas o multi-módulo usa \`pipeline\` y respeta la secuencia \`terreno -> planos -> cimientos -> estructura -> instalaciones -> acabados\` (\`contextbase blueprint\`). Nunca mezcles fases ni saltes pasos sin aprobar compuerta (\`CB_PHASE_ORDER\`).
4. **Disciplina Lean (7 escalones, \`contextbase_lean\`):** Antes de crear código recorre: (1) debe existir? (2) ya existe en el mapa? (3) stdlib? (4) capacidad nativa? (5) dep instalada? (6) una línea clara? (7) mínimo código completo con prueba. Nunca recortes validación en fronteras, manejo de errores, seguridad ni accesibilidad. Atajos deliberados llevan \`shortcut: <límite>, <cuándo actualizar>\`.
5. **Adaptabilidad, Especialistas y Telaraña:** Ajusta rigor al tamaño y complejidad (\`trivial|standard|complex|parallel\` con \`contextbase_sdd\`). Para trabajo multi-módulo en paralelo usa la Telaraña (\`contextbase web start --prey "<objetivo>" --spiders N\`) con hilos disjuntos y Árbitro Automático. Usa especialistas temporales solo cuando existan en \`contextbase/specialists/\`.
6. **Verificación unificada con evidencia:** Antes de cerrar cambios no triviales valida con \`contextbase_egm_review\` (\`unified\`), \`contextbase_slop\` y \`contextbase_review\`. No agregues atribución de IA en commits.
7. **Cierre, seguridad e idioma:** Registra cambios en \`contextbase/changelog.md\` (\`contextbase_log\`), decisiones duraderas en \`contextbase_memory\` (\`topic_key\`), tareas en \`contextbase/tasklist.md\` (\`contextbase_task\`), arquitectura en \`contextbase/fundamentos.md\` (\`contextbase_sync\`) y dependencias en \`contextbase/componentes.md\` (\`contextbase_audit\`). Jamás leas ni modifiques secretos (\`.env\`, \`*.key\`, \`*.pem\`, \`credentials.json\`). Toda salida y documentación va estrictamente en **español**.
<!-- CONTEXTBASE:END -->`;

/**
 * Inyecta o actualiza el bloque de reglas de contextbase en un archivo.
 * Devuelve false cuando el contenido en disco ya era identico (no reescribe ni cambia el mtime).
 */
function injectRuleInFile(filePath) {
  const startTag = '<!-- CONTEXTBASE:START -->';
  const endTag = '<!-- CONTEXTBASE:END -->';

  const existed = fs.existsSync(filePath);
  let content = '';
  if (existed) {
    content = fs.readFileSync(filePath, 'utf8');
  }

  const eol = content.includes('\r\n') ? '\r\n' : '\n';
  const block = eol === '\n' ? CONTEXTBASE_RULE_BLOCK : CONTEXTBASE_RULE_BLOCK.replace(/\n/g, eol);
  const startIdx = content.indexOf(startTag);
  const endIdx = content.indexOf(endTag);

  let updatedContent;
  if (startIdx !== -1 && endIdx > startIdx) {
    updatedContent = content.slice(0, startIdx) + block + content.slice(endIdx + endTag.length);
  } else if (startIdx !== -1) {
    // START sin END: se reemplaza desde la marca hasta el final (nunca se duplica el bloque).
    updatedContent = content.slice(0, startIdx) + block + eol;
  } else {
    const trimmed = content.trimEnd();
    updatedContent = trimmed.length > 0 ? `${trimmed}${eol}${eol}${block}${eol}` : `${block}${eol}`;
  }

  if (existed && updatedContent === content) return false;

  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, updatedContent, 'utf8');
  return true;
}

/**
 * El directorio personal no es un proyecto: ahi no se inyectan reglas de agente.
 */
function isHomeDirectory(projectDir) {
  const root = path.resolve(projectDir);
  const home = path.resolve(os.homedir());
  return process.platform === 'win32' ? root.toLowerCase() === home.toLowerCase() : root === home;
}

/**
 * Inyecta las directivas de ContextBase en todos los agentes comunes
 */
export function injectAgentRules(projectDir) {
  const root = path.resolve(projectDir);
  if (isHomeDirectory(root)) return [];
  const targetFiles = [
    path.join(root, 'AGENTS.md'),
    path.join(root, 'CLAUDE.md'),
    path.join(root, '.cursorrules'),
    path.join(root, '.windsurfrules')
  ];

  const optionalDirs = [
    ['.gemini', path.join(root, '.gemini', 'rules', 'contextbase.md')],
    ['.agents', path.join(root, '.agents', 'rules', 'contextbase.md')],
    ['.kilo', path.join(root, '.kilo', 'rules', 'contextbase.md')],
    ['.kilocode', path.join(root, '.kilocode', 'rules', 'contextbase.md')]
  ];

  // OpenCode ya lee AGENTS.md en la raiz: una copia en .opencode/rules/contextbase.md
  // duplica instrucciones y desperdicia tokens. Se poda cuando AGENTS.md existe.
  const redundantOpenCodeRule = path.join(root, '.opencode', 'rules', 'contextbase.md');
  if (fs.existsSync(redundantOpenCodeRule)) {
    try {
      fs.rmSync(redundantOpenCodeRule, { force: true });
      const rulesDir = path.dirname(redundantOpenCodeRule);
      if (fs.existsSync(rulesDir) && fs.readdirSync(rulesDir).length === 0) {
        fs.rmdirSync(rulesDir);
      }
    } catch {}
  }

  for (const [dirName, rulePath] of optionalDirs) {
    if (fs.existsSync(path.join(root, dirName))) {
      targetFiles.push(rulePath);
    }
  }

  const injected = [];
  for (const file of targetFiles) {
    try {
      // El directorio destino puede no existir todavia (.agents/rules/, .kilo/rules/...):
      // sin crearlo la inyeccion fallaba en silencio y el guardia reportaba deriva.
      fs.mkdirSync(path.dirname(file), { recursive: true });
      injectRuleInFile(file);
      injected.push(path.relative(root, file).replace(/\\/g, '/'));
    } catch {}
  }

  return injected;
}

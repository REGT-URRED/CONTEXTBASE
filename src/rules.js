import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const CONTEXTBASE_VERSION = (() => {
  try { return JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version || '0.0.0'; } catch { return '0.0.0'; }
})();

export const CONTEXTBASE_RULE_BLOCK = `<!-- CONTEXTBASE:START -->
<!-- CONTEXTBASE:v${CONTEXTBASE_VERSION} -->
## ContextBase: Memoria Estructurada, Disciplina Lean, SDD Adaptativo y Telaraña
> **Filosofía Central:** *"No es la IA, es quien controla a la IA"*

Protocolo autónomo obligatorio para cualquier agente (OpenCode, Kilo, Claude, Cursor, Windsurf, Gemini, Pi, Hermes):
1. **Inicio automático y garantía de entrega:** Al iniciar sesión o turno, consulta \`contextbase_context\` y \`contextbase_memory\` (action \`context\`). Si estás en un worktree \`.worktrees/swarm-*\`, lee \`contextbase/.spider-context.json\`, \`task.md\` y \`subagents.json\`. Guardar memoria nunca reemplaza responder al usuario: entrega siempre la respuesta completa al final.
2. **Disciplina Lean (7 escalones, \`contextbase_lean\`):** Antes de escribir código, recorre en orden: (1) debe existir? (2) ya existe en el mapa de reutilización? (3) librería estándar? (4) capacidad nativa? (5) dependencia instalada? (6) una línea clara? (7) mínimo código completo con prueba para lógica no trivial. Nunca recortes validación en fronteras, manejo de errores, seguridad ni accesibilidad. Atajos deliberados llevan \`shortcut: <límite>, <cuándo actualizar>\`.
3. **Adaptabilidad por complejidad (\`contextbase_adapt\`, \`contextbase_sdd\`):** Clasifica cada tarea (\`trivial|standard|complex|parallel\`). En cambios paralelos o multi-módulo lanza la Telaraña (\`contextbase web start --prey "<objetivo>" --spiders N\`) con hilos disjuntos y Árbitro Automático (\`PASS/REFIX/RERUN/FAIL\`). Usa los especialistas temporales provisionados en \`contextbase/specialists/\`.
4. **Verificación con evidencia:** Antes de cerrar cambios no triviales, valida con \`contextbase_slop\`, \`contextbase_review\` (thermos/4R/judgment/refute) y \`contextbase_egm_review\` cuando aplique. No agregues atribución de IA en commits.
5. **Cierre automático y seguridad:** Registra cambios en \`contextbase/changelog.md\` (\`contextbase_log\`), decisiones duraderas en \`contextbase_memory\` (con \`topic_key\`), tareas en \`contextbase/tasklist.md\` (\`contextbase_task\`), arquitectura en \`contextbase/fundamentos.md\` (\`contextbase_sync\`) y dependencias en \`contextbase/componentes.md\` (\`contextbase_audit\`). No leas ni modifiques secretos (\`.env\`, \`*.key\`, \`*.pem\`, \`credentials.json\`).
6. **Idioma:** Toda salida, bitácora y documentación debe mantenerse estrictamente en **español**.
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
    ['.kilocode', path.join(root, '.kilocode', 'rules', 'contextbase.md')],
    ['.opencode', path.join(root, '.opencode', 'rules', 'contextbase.md')]
  ];

  for (const [dirName, rulePath] of optionalDirs) {
    if (fs.existsSync(path.join(root, dirName))) {
      targetFiles.push(rulePath);
    }
  }

  const injected = [];
  for (const file of targetFiles) {
    try {
      // El directorio destino puede no existir todavia (.agents/rules/, .opencode/rules/...):
      // sin crearlo la inyeccion fallaba en silencio y el guardia reportaba deriva.
      fs.mkdirSync(path.dirname(file), { recursive: true });
      injectRuleInFile(file);
      injected.push(path.relative(root, file).replace(/\\/g, '/'));
    } catch {}
  }

  return injected;
}

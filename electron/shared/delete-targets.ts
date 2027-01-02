// What a plain delete command names: "rm -rf build" is the folder build. Anything a shell would still work out
// (a star, a variable, a second command, a pipe) is not read here: then the answer is null, and nobody guesses.

const BASH_FLAG = /^(?:-[rRfvdi]+|--recursive|--force|--verbose|--dir)$/;
const POWERSHELL_FLAG = /^-(?:r|rec|recurse|f|fo|force|rf|fr|verbose)$/i;
const POWERSHELL_PATH = /^-(?:path|literalpath)$/i;
/** Two dots, a root and the folder itself have no name a button could say. */
const nameless = (p: string) => /^(?:[a-z]:)?[\\/.]*$/i.test(p) || /(?:^|[\\/])\.\.?[\\/]*$/.test(p);

/** The words of one command as its shell splits them, or null when a shell would do more with them than split. */
function words(command: string, powershell: boolean): string[] | null {
  const out: string[] = [];
  let word: string | null = null;
  let quote = '';
  for (const c of command.trim()) {
    if (quote) {
      if (c === quote) quote = '';
      // Inside double quotes both shells still read variables, and Bash its backslashes.
      else if (quote === '"' && (c === '$' || c === '`' || (c === '\\' && !powershell))) return null;
      else word += c;
    } else if (c === '"' || c === "'") {
      quote = c;
      word ??= '';
    } else if (c === ' ' || c === '\t') {
      if (word !== null) out.push(word);
      word = null;
    } else if (/[;&|<>$`*?[\]{}()~%!#^\r\n@]/.test(c) || (c === '\\' && !powershell) || (c === ',' && powershell))
      return null;
    else word = (word ?? '') + c;
  }
  if (quote) return null;
  if (word !== null) out.push(word);
  return out;
}

/** The files and folders a command deletes, as it names them, when it does nothing else. */
export function deleteTargets(tool: string, input: unknown): string[] | null {
  const powershell = tool === 'PowerShell';
  if (!powershell && tool !== 'Bash') return null;
  const command = (input as { command?: unknown } | null)?.command;
  if (typeof command !== 'string') return null;
  const all = words(command, powershell);
  if (!all?.length) return null;
  const program = all[0]!.toLowerCase();
  if (!(powershell ? /^(?:remove-item|rm|del|erase|rd|ri|rmdir)$/ : /^(?:rm|rmdir|unlink)$/).test(program)) return null;
  const targets: string[] = [];
  let rest = false;
  for (const w of all.slice(1)) {
    if (!rest && !powershell && w === '--') rest = true;
    else if (!rest && w.startsWith('-')) {
      if (!(powershell ? POWERSHELL_FLAG.test(w) || POWERSHELL_PATH.test(w) : BASH_FLAG.test(w))) return null;
    } else targets.push(w);
  }
  return targets.length && !targets.some(nameless) ? targets : null;
}

/** What a button calls them: "build", or "3 items". */
export function targetsName(targets: readonly string[]): string {
  if (targets.length > 1) return `${targets.length} items`;
  return targets[0]!
    .replace(/[\\/]+$/, '')
    .split(/[\\/]/)
    .pop()!;
}

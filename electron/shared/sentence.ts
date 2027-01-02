// A capital at the start of a sentence, but not on a path, a file name or other code.

/** "src/units.ts", "units.ts", ".env", "@scope/name", "loadCity", "max_wind", "run()": written the way it has to be. */
export function looksLikeCode(word: string): boolean {
  const w = word.replace(/^["'“‘(]+|["'”’,;:!?]+$/g, '').replace(/\.+$/, '');
  return /[\\/_=<>{}[\]$#@]|^[.\-~%]|\w\.\w|\(\)|::|[a-z]\d*[A-Z]/.test(w);
}

/** `code`: words the writer marked as code, which plain text doesn't show any more. */
export function startWithCapital(text: string, code: ReadonlySet<string> = new Set()): string {
  const first = /^\S+/.exec(text)?.[0] ?? '';
  if (!first || looksLikeCode(first) || code.has(first.replace(/[.,;:!?]+$/, ''))) return text;
  return text[0]!.toUpperCase() + text.slice(1);
}

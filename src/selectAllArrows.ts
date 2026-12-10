// With all the text in a box selected (Ctrl+A), Up puts the caret at the very start and Down at the
// very end, as people expect from other editors. Chromium on Windows moves one line up from the
// end of the selection instead, which lands somewhere in the last lines.

/** Where the caret should go, or null to leave the key to the browser. */
export function caretAfterArrow(
  key: string,
  box: { value: string; selectionStart: number | null; selectionEnd: number | null },
  mods: { shift: boolean; ctrl: boolean; alt: boolean; meta: boolean },
): number | null {
  if (key !== 'ArrowUp' && key !== 'ArrowDown') return null;
  if (mods.shift || mods.ctrl || mods.alt || mods.meta) return null;
  const all = box.value.length;
  if (all === 0 || box.selectionStart !== 0 || box.selectionEnd !== all) return null;
  return key === 'ArrowUp' ? 0 : all;
}

/** Listens on the whole page: every text box and one-line field gets it. Returns the remover. */
export function installSelectAllArrows(doc: Document = document): () => void {
  const onKey = (e: KeyboardEvent) => {
    if (e.defaultPrevented || e.isComposing) return;
    const t = e.target;
    if (!(t instanceof HTMLTextAreaElement) && !(t instanceof HTMLInputElement)) return;
    if (t instanceof HTMLInputElement && !['text', 'search', 'url', 'tel', 'password'].includes(t.type)) return;
    const at = caretAfterArrow(e.key, t, { shift: e.shiftKey, ctrl: e.ctrlKey, alt: e.altKey, meta: e.metaKey });
    if (at === null) return;
    e.preventDefault();
    t.setSelectionRange(at, at);
    // Bring the caret's line into view in a long text box.
    if (t instanceof HTMLTextAreaElement) t.scrollTop = at === 0 ? 0 : t.scrollHeight;
  };
  // Bubble phase: a menu that takes the arrows (slash commands, @ files) has already had its turn.
  doc.addEventListener('keydown', onKey);
  return () => doc.removeEventListener('keydown', onKey);
}

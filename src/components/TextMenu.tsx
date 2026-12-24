import { useEffect } from 'react';
import { api, unwrap } from '../api';
import { chatPageOf, sendQuote } from '../chat/quote';
import { useContextMenu } from './ContextMenu';
import type { MenuItem } from './Menu';

// Right-click in a text box: Undo, Cut, Copy, Paste and Select all, in Nightport's own menu. In
// the chat's text: Copy (what's selected), Copy code (in a code block) and Copy message. The window
// does the editing (app:edit), so Paste comes from the clipboard straight into the box and the
// page never reads the clipboard itself.

type Action = 'undo' | 'cut' | 'copy' | 'paste' | 'selectAll';

/** Inputs that take typing; a checkbox or a button doesn't get the menu. */
const TYPED = new Set(['text', 'search', 'url', 'email', 'password', 'tel', 'number']);

function fieldOf(target: EventTarget | null): HTMLElement | null {
  const el = target instanceof Element ? target.closest('textarea, input, [contenteditable="true"]') : null;
  if (el instanceof HTMLInputElement && !TYPED.has(el.type)) return null;
  return el instanceof HTMLElement ? el : null;
}

const copy = (text: string) => () => void navigator.clipboard.writeText(text);

/** What's worth copying under a right-click outside a box: the selection, the code, the message. */
function readingItems(target: EventTarget | null, selected: string): MenuItem[] {
  const el = target instanceof Element ? target : null;
  const items: MenuItem[] = [];
  if (selected.trim())
    items.push({ id: 'copy', label: 'Copy', hint: 'Ctrl+C', testId: 'text-menu-copy', run: copy(selected) });
  // Words picked out of a message in a chat with a message box: reply to just those.
  const inMessage = el?.closest('.msg');
  if (selected.trim() && inMessage && chatPageOf(el)?.querySelector('[data-testid="composer"]'))
    items.push({
      id: 'reply',
      label: 'Reply to selection',
      testId: 'text-menu-reply',
      run: () => sendQuote(selected, inMessage),
    });
  const code = el?.closest('.code-block pre, pre.tool-io');
  if (code instanceof HTMLElement && code.innerText.trim())
    items.push({
      id: 'copy-code',
      label: 'Copy code',
      testId: 'text-menu-copy-code',
      run: copy(code.innerText.replace(/\n$/, '')),
    });
  // A message's own words: an answer's Markdown or my message's text, not its buttons.
  const body = el?.closest('.msg')?.querySelector('.markdown, .msg-text');
  if (body instanceof HTMLElement && body.innerText.trim())
    items.push({
      id: 'copy-message',
      label: 'Copy message',
      testId: 'text-menu-copy-message',
      run: copy(body.innerText.trim()),
    });
  return items;
}

export function TextMenu() {
  const context = useContextMenu();
  const { openAt } = context;

  useEffect(() => {
    const onContextMenu = (e: MouseEvent) => {
      // A row with a menu of its own (a chat in the sidebar) has opened it already.
      if (e.defaultPrevented) return;
      const field = fieldOf(e.target);
      const selected = window.getSelection()?.toString() ?? '';
      if (!field) {
        const items = readingItems(e.target, selected);
        if (items.length === 0) return;
        e.preventDefault();
        openAt(e.clientX, e.clientY, 'Copy', items, null);
        return;
      }
      e.preventDefault();
      const input = field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement ? field : null;
      const locked = input ? input.readOnly || input.disabled : false;
      const secret = field instanceof HTMLInputElement && field.type === 'password';
      const someSelected = input ? input.selectionStart !== input.selectionEnd : selected !== '';
      // The box gets focus back first: the window acts on what has focus.
      const act = (action: Action) => () => {
        field.focus();
        void unwrap(api.app.edit({ action })).catch(() => undefined);
      };
      openAt(
        e.clientX,
        e.clientY,
        'Text box',
        [
          { id: 'undo', label: 'Undo', hint: 'Ctrl+Z', disabled: locked, testId: 'text-menu-undo', run: act('undo') },
          {
            id: 'cut',
            label: 'Cut',
            hint: 'Ctrl+X',
            separatorBefore: true,
            disabled: locked || secret || !someSelected,
            testId: 'text-menu-cut',
            run: act('cut'),
          },
          {
            id: 'copy',
            label: 'Copy',
            hint: 'Ctrl+C',
            disabled: secret || !someSelected,
            testId: 'text-menu-copy',
            run: act('copy'),
          },
          {
            id: 'paste',
            label: 'Paste',
            hint: 'Ctrl+V',
            disabled: locked,
            testId: 'text-menu-paste',
            run: act('paste'),
          },
          {
            id: 'select-all',
            label: 'Select all',
            hint: 'Ctrl+A',
            separatorBefore: true,
            testId: 'text-menu-select-all',
            run: act('selectAll'),
          },
        ],
        field,
      );
    };
    document.addEventListener('contextmenu', onContextMenu);
    return () => document.removeEventListener('contextmenu', onContextMenu);
  }, [openAt]);

  return context.menu;
}

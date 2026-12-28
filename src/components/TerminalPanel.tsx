// Terminals under a chat, in its working folder: tabs, a shell to pick, and a button that puts output
// into the message box. The shells run in the main process (electron/terminal/terminals.ts) and go on
// while the panel is closed or another chat is open; what they drew is kept here meanwhile.
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { FitAddon } from '@xterm/addon-fit';
import { Terminal } from '@xterm/xterm';
import '@xterm/xterm/css/xterm.css';
import './terminal-panel.css';
import type { TerminalInfo, TerminalShell } from '../../electron/shared/types';
import { api, unwrap } from '../api';
import { keybindings, matchesShortcut, useKeybindings } from '../keybindings';
import { useRedactor } from '../recording';
import { Icon } from './Icon';
import { Menu } from './Menu';
import { terminalQuote } from './terminalText';
import { appendToDraft, chatDraftKey } from './useDraft';

const SHELL_KEY = 'nightport:terminal-shell';
/** The main process holds a busy program back until this much more is on the screen. */
const TELL_EVERY = 100_000;

interface Live {
  term: Terminal;
  fit: FitAddon;
  /** The element it draws in, moved into whichever panel shows it. */
  host: HTMLDivElement;
  drawn: number;
  /** Output that came while its earlier output was still being fetched. */
  early: string[] | null;
}

const live = new Map<string, Live>();
const ended = new Set<(id: string, exitCode: number) => void>();

function write(id: string, t: Live, data: string) {
  t.term.write(data, () => {
    t.drawn += data.length;
    if (t.drawn < TELL_EVERY) return;
    const chars = t.drawn;
    t.drawn = 0;
    void api.terminal.drawn({ id, chars });
  });
}

function forget(id: string) {
  const t = live.get(id);
  if (!t) return;
  live.delete(id);
  t.host.remove();
  t.term.dispose();
}

let listening = false;
function listen() {
  if (listening) return;
  listening = true;
  api.terminal.onEvent((e) => {
    if (e.kind === 'gone') {
      for (const [id, t] of live) if (t.host.dataset.chat === String(e.chatId)) forget(id);
      return;
    }
    if (e.kind === 'exit') for (const tell of ended) tell(e.id, e.exitCode);
    const t = live.get(e.id);
    if (!t) return;
    const text = e.kind === 'data' ? e.data : endLine(e.exitCode);
    if (t.early) t.early.push(text);
    else write(e.id, t, text);
  });
}

const endLine = (code: number) =>
  `\r\n\x1b[0m\x1b[2m[The shell ended${code ? ` with code ${code}` : ''}. Close this tab or open a new one.]\x1b[0m\r\n`;

/** A theme color as xterm reads it. The themes are written in OKLCH. */
function hex(name: string): string {
  const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  if (!ctx || !value) return '#cccccc';
  ctx.fillStyle = value;
  ctx.fillRect(0, 0, 1, 1);
  const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
  return `#${[r, g, b].map((n) => n!.toString(16).padStart(2, '0')).join('')}`;
}

const colors = () => ({
  background: hex('--color-page'),
  foreground: hex('--color-text'),
  cursor: hex('--color-brand'),
  cursorAccent: hex('--color-page'),
  selectionBackground: hex('--color-selected'),
  black: '#3b3f4c',
  red: '#f28b82',
  green: '#7fd88f',
  yellow: '#f0c674',
  blue: '#82aaff',
  magenta: '#c99bf0',
  cyan: '#7fd3dc',
  white: '#d5d7de',
  brightBlack: '#8b90a0',
  brightRed: '#ffa8a0',
  brightGreen: '#a3ecb0',
  brightYellow: '#ffdd95',
  brightBlue: '#a9c4ff',
  brightMagenta: '#dcbcf8',
  brightCyan: '#a5e8ef',
  brightWhite: '#ffffff',
});

function make(info: TerminalInfo, onError: (message: string) => void): Live {
  const style = getComputedStyle(document.documentElement);
  const term = new Terminal({
    fontFamily: style.getPropertyValue('--font-mono').trim() || 'Consolas, monospace',
    fontSize: 13,
    lineHeight: 1.2,
    scrollback: 5000,
    cursorBlink: !matchMedia('(prefers-reduced-motion: reduce)').matches,
    // A program's own colors stay readable on every theme.
    minimumContrastRatio: 4.5,
    theme: colors(),
  });
  const fit = new FitAddon();
  term.loadAddon(fit);
  const host = document.createElement('div');
  host.className = 'terminal-host';
  host.dataset.chat = String(info.chatId);
  const t: Live = { term, fit, host, drawn: 0, early: [] };
  live.set(info.id, t);

  term.attachCustomKeyEventHandler((e) => {
    if (e.type !== 'keydown') return true;
    // The keys that hide this panel, and Ctrl+1 to Ctrl+9 for the chat tabs, work from in here too.
    if (matchesShortcut(e, keybindings().toggleTerminal)) return false;
    if (!e.ctrlKey || e.altKey || e.metaKey) return true;
    if (!e.shiftKey && /^[1-9]$/.test(e.key)) return false;
    const k = e.key.toLowerCase();
    // Ctrl+C copies while something is selected, and stops the program otherwise.
    if (k === 'c' && term.hasSelection()) {
      e.preventDefault();
      void navigator.clipboard.writeText(term.getSelection()).catch(() => onError("Couldn't copy that."));
      term.clearSelection();
      return false;
    }
    // The window pastes into the terminal's own box, and it goes on from there as a paste.
    if (k === 'v') return false;
    // Nightport's own shortcuts with Shift; without it, Ctrl and a letter belong to the shell.
    return !e.shiftKey;
  });
  term.onData((data) => {
    for (let at = 0; at < data.length; at += 500_000)
      void unwrap(api.terminal.write({ id: info.id, data: data.slice(at, at + 500_000) })).catch(() => undefined);
  });
  term.onResize(({ cols, rows }) => void api.terminal.resize({ id: info.id, cols, rows }));

  void unwrap(api.terminal.attach({ id: info.id }))
    .then(({ info: now, output }) => {
      if (output) write(info.id, t, output);
      if (now.exitCode !== null) t.term.write(endLine(now.exitCode));
      for (const piece of t.early ?? []) write(info.id, t, piece);
      t.early = null;
      void api.terminal.resize({ id: info.id, cols: term.cols, rows: term.rows });
    })
    .catch((e: unknown) => onError(e instanceof Error ? e.message : String(e)));
  return t;
}

/** One terminal, drawn in this element for as long as it is shown. */
function Screen({ info, label, onError }: { info: TerminalInfo; label: string; onError(message: string): void }) {
  const box = useRef<HTMLDivElement>(null);
  const { id } = info;
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const t = live.get(id) ?? make(info, onError);
    el.append(t.host);
    if (!t.term.element) t.term.open(t.host);
    t.term.options.theme = colors();
    t.term.textarea?.setAttribute('aria-label', label);
    let frame = 0;
    const fit = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (el.clientWidth > 40 && el.clientHeight > 20) t.fit.fit();
      });
    };
    const watch = new ResizeObserver(fit);
    watch.observe(el);
    // Measured again once the font is there: it was laid out with another one's widths.
    void document.fonts.ready.then(fit);
    t.term.focus();
    return () => {
      cancelAnimationFrame(frame);
      watch.disconnect();
      if (t.host.parentElement === el) t.host.remove();
    };
  }, [id]); // eslint-disable-line react-hooks/exhaustive-deps
  return <div ref={box} className="terminal-screen" data-testid="terminal-screen" />;
}

/** What is selected, or else what is on the screen. */
function wordsOf(term: Terminal): string {
  if (term.hasSelection()) return term.getSelection();
  const buffer = term.buffer.active;
  const lines: string[] = [];
  const last = Math.min(buffer.length, buffer.viewportY + term.rows);
  for (let i = buffer.viewportY; i < last; i++) {
    const line = buffer.getLine(i);
    if (!line) continue;
    const text = line.translateToString(true);
    // A long line the window folded is one line again.
    if (line.isWrapped && lines.length) lines[lines.length - 1] += text;
    else lines.push(text);
  }
  return lines.join('\n');
}

export default function TerminalPanel({
  chatId,
  onError,
  onClose,
}: {
  chatId: number;
  onError(message: string): void;
  /** Hides the panel; its shells go on. */
  onClose(): void;
}) {
  const rec = useRedactor();
  const keys = useKeybindings();
  const [tabs, setTabs] = useState<TerminalInfo[]>([]);
  const [shown, setShown] = useState<string | null>(null);
  const [shells, setShells] = useState<TerminalShell[]>([]);
  const [note, setNote] = useState('');
  const opening = useRef(false);
  const fail = useCallback((e: unknown) => onError(e instanceof Error ? e.message : String(e)), [onError]);

  const open = useCallback(
    async (shell?: string) => {
      if (opening.current) return;
      opening.current = true;
      try {
        const pick = shell ?? localStorage.getItem(SHELL_KEY) ?? undefined;
        const info = await unwrap(api.terminal.open({ chatId, ...(pick ? { shell: pick } : {}), cols: 100, rows: 16 }));
        if (shell) localStorage.setItem(SHELL_KEY, shell);
        setTabs((cur) => [...cur, info]);
        setShown(info.id);
      } catch (e) {
        fail(e);
      } finally {
        opening.current = false;
      }
    },
    [chatId, fail],
  );

  useEffect(() => {
    listen();
    let here = true;
    void unwrap(api.terminal.shells())
      .then((s) => here && setShells(s))
      .catch(fail);
    void unwrap(api.terminal.list({ chatId }))
      .then((list) => {
        if (!here) return;
        setTabs(list);
        if (list.length) setShown(list.at(-1)!.id);
        else void open();
      })
      .catch(fail);
    const onEnd = (id: string, exitCode: number) =>
      setTabs((cur) => cur.map((t) => (t.id === id ? { ...t, exitCode } : t)));
    ended.add(onEnd);
    return () => {
      here = false;
      ended.delete(onEnd);
    };
  }, [chatId, open, fail]);

  useEffect(() => {
    if (!note) return;
    const t = setTimeout(() => setNote(''), 5000);
    return () => clearTimeout(t);
  }, [note]);

  const close = (id: string) => {
    void unwrap(api.terminal.close({ id })).catch(fail);
    forget(id);
    const at = tabs.findIndex((t) => t.id === id);
    const left = tabs.filter((t) => t.id !== id);
    setTabs(left);
    if (left.length === 0) onClose();
    else if (shown === id) setShown(left[Math.min(at, left.length - 1)]!.id);
  };

  const nameOf = (t: TerminalInfo) =>
    tabs.filter((x) => x.shell === t.shell).length > 1 || t.number > 1 ? `${t.name} (${t.number})` : t.name;
  const current = tabs.find((t) => t.id === shown) ?? null;

  const toMessage = () => {
    const t = current && live.get(current.id);
    if (!current || !t) return;
    const words = wordsOf(t.term);
    if (!words.trim()) return setNote('There is nothing in the terminal yet.');
    appendToDraft(chatDraftKey(chatId), terminalQuote(current.name, words));
    setNote('It is in your message box.');
  };

  return (
    <section className="terminal-panel" aria-label="Terminal" data-testid="terminal-panel">
      <div className="terminal-bar">
        <div className="terminal-tabs" role="tablist" aria-label="Terminals">
          {tabs.map((t, i) => (
            <div
              key={t.id}
              className={`terminal-tab${t.id === shown ? ' on' : ''}${t.exitCode !== null ? ' ended' : ''}`}
            >
              <button
                type="button"
                role="tab"
                id={`terminal-tab-${t.id}`}
                aria-selected={t.id === shown}
                aria-controls="terminal-view"
                tabIndex={t.id === shown ? 0 : -1}
                title={t.exitCode !== null ? `${nameOf(t)}, ended` : rec.on ? nameOf(t) : `${nameOf(t)} in ${t.cwd}`}
                onClick={() => {
                  setShown(t.id);
                  live.get(t.id)?.term.focus();
                }}
                onKeyDown={(e) => {
                  const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
                  if (!step) return;
                  e.preventDefault();
                  const next = tabs[(i + step + tabs.length) % tabs.length]!;
                  document.getElementById(`terminal-tab-${next.id}`)?.focus();
                }}
              >
                {nameOf(t)}
              </button>
              <button
                type="button"
                className="icon-only ghost"
                aria-label={`Close ${nameOf(t)}`}
                title="Close: stops what runs in it"
                onClick={() => close(t.id)}
              >
                <Icon name="x" size={12} />
              </button>
            </div>
          ))}
        </div>
        <button
          type="button"
          className="icon-only ghost"
          aria-label="New terminal"
          title="New terminal"
          data-testid="terminal-new"
          onClick={() => void open()}
        >
          <Icon name="plus" size={15} />
        </button>
        {shells.length > 1 && (
          <Menu
            label="New terminal with another shell"
            align="start"
            testId="terminal-shells"
            className="icon-only ghost"
            items={shells.map((s) => ({ id: s.id, label: s.name, icon: 'terminal', run: () => void open(s.id) }))}
          >
            <Icon name="chevronDown" size={14} />
          </Menu>
        )}
        <span className="terminal-note" role="status">
          {note}
        </span>
        <button
          type="button"
          className="ghost small"
          disabled={!current || rec.on}
          title="Puts what you selected, or else what is on the screen, into this chat's message box"
          data-testid="terminal-to-message"
          onClick={toMessage}
        >
          <Icon name="reply" size={14} />
          Add to message
        </button>
        <button
          type="button"
          className="icon-only ghost"
          aria-label="Hide terminal"
          title={`Hide (${keys.toggleTerminal}). What runs in it goes on.`}
          data-testid="terminal-hide"
          onClick={onClose}
        >
          <Icon name="chevronDown" size={16} />
        </button>
      </div>
      <div
        id="terminal-view"
        role="tabpanel"
        className="terminal-view"
        {...(current ? { 'aria-labelledby': `terminal-tab-${current.id}` } : { 'aria-label': 'Terminal' })}
      >
        {rec.on ? (
          <p className="terminal-hidden" data-testid="terminal-recording">
            The terminal is hidden while recording mode is on: it can show real names and folders.
          </p>
        ) : (
          current && (
            <Screen
              key={current.id}
              info={current}
              label={`${nameOf(current)}. Control and backquote goes back to the message box.`}
              onError={onError}
            />
          )
        )}
      </div>
    </section>
  );
}

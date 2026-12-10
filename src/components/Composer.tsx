import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { MAX_MESSAGE_FILES, type AttachmentInfo, type SlashCommandInfo } from '../../electron/shared/types';
import { api, unwrap } from '../api';
import { useDraft } from './useDraft';
import { Icon } from './Icon';
import { FullView, fileSize, useThumb } from './FilesPane';
import { DictateButton, insertDictation, useDictation } from './Dictation';

const MAX_FILES = MAX_MESSAGE_FILES;

type Pending = AttachmentInfo;

// Files attached to a message I haven't sent yet, per chat: they stay when I leave the chat and
// come back (and across a restart, by id, checked against what is still unsent).
const drafts = new Map<number, Pending[]>();
const draftKey = (chatId: number) => `nightport:attach:${chatId}`;
function storeDraft(chatId: number, items: Pending[]): void {
  drafts.set(chatId, items);
  try {
    if (items.length) localStorage.setItem(draftKey(chatId), JSON.stringify(items.map((a) => a.id)));
    else localStorage.removeItem(draftKey(chatId));
  } catch {
    // Storage full or off: they still stay while Nightport is open.
  }
}
function savedDraftIds(chatId: number): number[] {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(draftKey(chatId)) ?? '[]');
    return Array.isArray(v) ? v.filter((n): n is number => Number.isInteger(n) && n > 0).slice(0, 20) : [];
  } catch {
    return [];
  }
}

/** A file waiting to go with my next message: its picture, name and size, and a way to take it off. */
function PendingChip({
  chatId,
  file,
  onPreview,
  onRemove,
}: {
  chatId: number;
  file: Pending;
  onPreview(file: Pending, dataUrl: string): void;
  onRemove(): void;
}) {
  const thumb = useThumb(chatId, file);
  const body = (
    <>
      {thumb ? <img src={thumb} alt="" /> : <Icon name="file" size={14} />}
      <span className="label">{file.name}</span>
      <span className="file-size">{fileSize(file.size)}</span>
    </>
  );
  return (
    <li className="attach-chip" title={`${file.name}, ${fileSize(file.size)}`}>
      {thumb ? (
        <button
          type="button"
          className="attach-chip-main"
          title={`Preview ${file.name}`}
          onClick={() => onPreview(file, thumb)}
          data-testid={`pending-preview-${file.id}`}
        >
          {body}
        </button>
      ) : (
        body
      )}
      <button type="button" className="ghost icon-only" aria-label={`Remove ${file.name}`} onClick={onRemove}>
        <Icon name="x" size={12} />
      </button>
    </li>
  );
}

interface Props {
  chatId: number;
  cwd: string;
  busy: boolean;
  /** The chat is paused: what I write is kept, not sent. */
  paused?: boolean;
  /** The chat has messages: the box asks for a reply, as Claude's does. */
  started?: boolean;
  providerName: string;
  /** The chat's model, effort and permission pickers, shown under the message box. */
  controls?: ReactNode;
  /** The context ring, at the end of the controls under the box. */
  meter?: ReactNode;
  /** Text to put in the box (it replaces what's there), with a counter so the same text can come again. */
  fill?: { text: string; n: number } | null;
  /** Sends, or, while the model works, queues it for when the turn ends. */
  onSend(text: string, attachmentIds: number[]): Promise<boolean>;
  /** Stops the running turn and sends this at once. */
  onSendNow(text: string, attachmentIds: number[]): Promise<boolean>;
  onInterrupt(): void;
  onError(message: string): void;
}

/** Subsequence match with a bonus for matches at path segment starts; lower is better, null is no match. */
export function fuzzyScore(query: string, path: string): number | null {
  const q = query.toLowerCase();
  const p = path.toLowerCase();
  if (!q) return p.length;
  let score = 0;
  let last = -1;
  for (const ch of q) {
    const i = p.indexOf(ch, last + 1);
    if (i < 0) return null;
    const boundary = i === 0 || '/\\._-'.includes(p[i - 1]!);
    score += i - last - 1 - (boundary ? 2 : 0);
    last = i;
  }
  return score + p.length / 100;
}

/** The @mention being typed at the caret, if any. */
function mentionAt(text: string, caret: number): { start: number; query: string } | null {
  const before = text.slice(0, caret);
  const m = /(^|\s)@([^\s@]*)$/.exec(before);
  if (!m) return null;
  return { start: caret - m[2]!.length - 1, query: m[2]! };
}

function relativeTo(cwd: string, full: string): string {
  const norm = (s: string) => s.replace(/\//g, '\\').replace(/\\+$/, '');
  const base = norm(cwd);
  const f = norm(full);
  if (f.toLowerCase().startsWith(`${base.toLowerCase()}\\`)) return f.slice(base.length + 1).replace(/\\/g, '/');
  return f;
}

const quoteIfNeeded = (p: string) => (/\s/.test(p) ? `"${p}"` : p);

export function Composer({
  chatId,
  cwd,
  busy,
  paused,
  started,
  providerName,
  controls,
  meter,
  fill,
  onSend,
  onSendNow,
  onInterrupt,
  onError,
}: Props) {
  // What I've typed and not sent is kept per chat (useDraft.ts).
  const [text, setText] = useDraft(`nightport:draft:${chatId}`);
  const [files, setFiles] = useState<string[] | null>(null);
  const [mention, setMention] = useState<{ start: number; query: string } | null>(null);
  const [active, setActive] = useState(0);
  const [pending, setPendingState] = useState<Pending[]>(() => drafts.get(chatId) ?? []);
  const [previewing, setPreviewing] = useState<{ file: Pending; dataUrl: string } | null>(null);
  const chatRef = useRef(chatId);
  chatRef.current = chatId;
  /** Changes one chat's waiting files (the one I'm in, or one I left while a file was still copying). */
  const setPendingFor = (cid: number, change: (cur: Pending[]) => Pending[]) => {
    const next = change(drafts.get(cid) ?? []);
    storeDraft(cid, next);
    if (cid === chatRef.current) setPendingState(next);
  };
  const setPending = (change: (cur: Pending[]) => Pending[]) => setPendingFor(chatId, change);
  useEffect(() => {
    setPendingState(drafts.get(chatId) ?? []);
    if (drafts.has(chatId)) return;
    const ids = savedDraftIds(chatId);
    if (!ids.length) return;
    void unwrap(api.attachments.unsent({ chatId, ids }))
      .then((items) => {
        if (!drafts.has(chatId)) storeDraft(chatId, items);
        if (chatRef.current === chatId) setPendingState(drafts.get(chatId) ?? items);
      })
      .catch(() => undefined);
  }, [chatId]);
  const [dragging, setDragging] = useState(false);
  // Typing a command: "/" and its name, nothing after yet. The list is asked for each time it opens
  // (Claude Code's own arrive once a Claude chat has started); Esc puts it away until the next "/".
  const typingCommand = /^\/(\S*)$/.exec(text);
  const [commands, setCommands] = useState<SlashCommandInfo[]>([]);
  const [commandsAway, setCommandsAway] = useState(false);
  const commandOpen = Boolean(typingCommand) && !commandsAway;
  useEffect(() => {
    if (!commandOpen) return;
    void unwrap(api.chats.commands({ chatId }))
      .then(setCommands)
      .catch(() => setCommands([]));
  }, [commandOpen, chatId]);
  useEffect(() => {
    if (!typingCommand) setCommandsAway(false);
  }, [Boolean(typingCommand)]); // eslint-disable-line react-hooks/exhaustive-deps
  const commandMatches = useMemo(() => {
    if (!typingCommand) return [];
    const q = typingCommand[1]!.toLowerCase();
    const starts = commands.filter((c) => c.name.toLowerCase().startsWith(q));
    const inside = commands.filter((c) => !c.name.toLowerCase().startsWith(q) && c.name.toLowerCase().includes(q));
    return [...starts, ...inside].slice(0, 14);
  }, [typingCommand?.[1], commands]); // eslint-disable-line react-hooks/exhaustive-deps
  /** Puts the command in the box: with a space after it when it takes words. */
  const pickCommand = (c: SlashCommandInfo) => {
    const next = `/${c.name}${c.args ? ' ' : ''}`;
    setText(next);
    if (!c.args) setCommandsAway(true);
    requestAnimationFrame(() => {
      ref.current?.setSelectionRange(next.length, next.length);
      ref.current?.focus();
    });
  };
  const ref = useRef<HTMLTextAreaElement>(null);
  const report = (e: unknown) => onError(e instanceof Error ? e.message : String(e));
  // Speech to text: the words go in where the caret was when they arrive.
  const textRef = useRef(text);
  textRef.current = text;
  const dictation = useDictation((words) => {
    const box = ref.current;
    const caret = box && document.activeElement === box ? box.selectionStart : textRef.current.length;
    const next = insertDictation(textRef.current, caret, words);
    setText(next.text);
    requestAnimationFrame(() => {
      ref.current?.focus();
      ref.current?.setSelectionRange(next.caret, next.caret);
    });
  }, onError);
  useEffect(() => {
    if (!fill) return;
    setText(fill.text);
    ref.current?.focus();
  }, [fill?.n]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Copies files into the chat's files folder. Real files go by path; pasted images as bytes. */
  const attach = async (files: File[]) => {
    if (!files.length) return;
    if (pending.length + files.length > MAX_FILES) {
      onError(
        `That's ${pending.length + files.length} files: a message takes up to ${MAX_FILES}. Send them in two messages, or zip them.`,
      );
      return;
    }
    const cid = chatId;
    try {
      const withPath = files.filter((f) => api.files.pathForFile(f));
      const added: Pending[] = [];
      if (withPath.length) added.push(...(await unwrap(api.attachments.addFiles(cid, withPath))));
      for (const f of files.filter((x) => !withPath.includes(x))) {
        const data = new Uint8Array(await f.arrayBuffer());
        // A clipboard image has no name of its own: a screenshot for a quick fix, kept a week, not filed.
        const pasted = !f.name || f.name === 'image.png';
        const name = pasted ? `pasted image.${f.type.split('/')[1] || 'png'}` : f.name;
        added.push(await unwrap(api.attachments.addData({ chatId: cid, name, data, temp: pasted || undefined })));
      }
      setPendingFor(cid, (cur) => [...cur, ...added]);
    } catch (e) {
      report(e);
    }
  };

  const unattach = (a: Pending) => {
    const cid = chatId;
    void unwrap(api.attachments.remove({ id: a.id }))
      .then(() => setPendingFor(cid, (cur) => cur.filter((x) => x.id !== a.id)))
      .catch((e: unknown) => {
        // Already gone (sent, or swept): take it off the list anyway.
        setPendingFor(cid, (cur) => cur.filter((x) => x.id !== a.id));
        report(e);
      });
  };

  const pickFiles = () => {
    const cid = chatId;
    void unwrap(api.attachments.pick({ chatId: cid }))
      .then((added) => setPendingFor(cid, (cur) => [...cur, ...added]))
      .catch(report);
  };

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 280)}px`;
  }, [text]);

  useEffect(() => {
    ref.current?.focus();
    setFiles(null);
  }, [chatId]);

  useEffect(() => {
    if (!mention || files) return;
    unwrap(api.files.list({ chatId }))
      .then(setFiles)
      .catch((e: unknown) => onError(e instanceof Error ? e.message : String(e)));
  }, [mention, files, chatId, onError]);

  const matches = useMemo(() => {
    if (!mention || !files) return [];
    return files
      .map((f) => ({ f, s: fuzzyScore(mention.query, f) }))
      .filter((x): x is { f: string; s: number } => x.s !== null)
      .sort((a, b) => a.s - b.s)
      .slice(0, 8)
      .map((x) => x.f);
  }, [mention, files]);

  const insert = (value: string, start: number, end: number) => {
    const next = `${text.slice(0, start)}${value}${text.slice(end)}`;
    setText(next);
    const caret = start + value.length;
    requestAnimationFrame(() => {
      ref.current?.setSelectionRange(caret, caret);
      ref.current?.focus();
    });
  };

  const pick = (file: string) => {
    if (!mention) return;
    const caret = ref.current?.selectionStart ?? text.length;
    insert(`@${quoteIfNeeded(file)} `, mention.start, caret);
    setMention(null);
  };

  /** Sends (or queues, while the model works); `now` stops the running turn and sends at once. */
  const send = async (now = false) => {
    // Only the end is trimmed: a leading space before "/" sends it as a message, not a command.
    const t = text.trim()
      ? text.trimEnd()
      : pending.length
        ? `See the attached file${pending.length === 1 ? '' : 's'}.`
        : '';
    if (!t) return;
    // Files can pile up past the limit (several pastes, or the picker): say so, plainly, before sending.
    if (pending.length > MAX_FILES) {
      onError(
        `That's ${pending.length} files: a message takes up to ${MAX_FILES}. Remove ${pending.length - MAX_FILES}, or send them in two messages.`,
      );
      return;
    }
    if (
      await (now && busy ? onSendNow : onSend)(
        t,
        pending.map((p) => p.id),
      )
    ) {
      setText('');
      setPending(() => []);
    }
  };

  /** Files from inside the working folder become @ mentions; anything else is attached. */
  const onDrop = (e: React.DragEvent<HTMLElement>) => {
    setDragging(false);
    const dropped = [...e.dataTransfer.files];
    if (!dropped.length) return;
    e.preventDefault();
    const inside = (f: File) => {
      const p = api.files.pathForFile(f);
      return Boolean(p) && relativeTo(cwd, p) !== p.replace(/\//g, '\\').replace(/\\+$/, '');
    };
    const mentions = dropped.filter(inside).map((f) => relativeTo(cwd, api.files.pathForFile(f)));
    if (mentions.length) {
      const caret = ref.current?.selectionStart ?? text.length;
      insert(`${mentions.map((p) => `@${quoteIfNeeded(p)}`).join(' ')} `, caret, caret);
    }
    void attach(dropped.filter((f) => !inside(f)));
  };

  return (
    <div className="composer">
      {commandOpen && commandMatches.length > 0 && (
        <ul className="mention-list command-list" role="listbox" aria-label="Commands" data-testid="command-list">
          {commandMatches.map((c, i) => (
            <li key={`${c.source}:${c.name}`} role="option" aria-selected={i === active}>
              <button
                type="button"
                className={`row-main command-row ${i === active ? 'selected' : ''}`}
                onMouseEnter={() => setActive(i)}
                onMouseDown={(e) => {
                  e.preventDefault();
                  pickCommand(c);
                }}
                data-testid={`command-${c.name}`}
              >
                <span className="command-name">
                  /{c.name}
                  {c.args && <span className="command-args"> {c.args}</span>}
                </span>
                <span className="command-desc">{c.description}</span>
                {c.source === 'claude' && <span className="command-source">Claude Code</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
      {mention && matches.length > 0 && (
        <ul className="mention-list" role="listbox" aria-label="Files" data-testid="mention-list">
          {matches.map((f, i) => (
            <li key={f} role="option" aria-selected={i === active}>
              <button
                type="button"
                className={`row-main mono ${i === active ? 'selected' : ''}`}
                onMouseDown={(e) => {
                  e.preventDefault();
                  pick(f);
                }}
              >
                <Icon name="file" size={13} />
                <span className="label">{f}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <div
        className={`composer-box ${dragging ? 'dragging' : ''}`}
        onDragOver={(e) => {
          if (!e.dataTransfer.types.includes('Files')) return;
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false);
        }}
        onDrop={onDrop}
      >
        {pending.length > 0 && (
          <ul className="attach-list" aria-label="Files to send" data-testid="pending-attachments">
            {pending.map((a) => (
              <PendingChip
                key={a.id}
                chatId={chatId}
                file={a}
                onPreview={(file, dataUrl) => setPreviewing({ file, dataUrl })}
                onRemove={() => unattach(a)}
              />
            ))}
          </ul>
        )}
        {previewing && (
          <FullView
            name={previewing.file.name}
            size={fileSize(previewing.file.size)}
            preview={{ kind: 'image', dataUrl: previewing.dataUrl, size: previewing.file.size }}
            onError={onError}
            onClose={() => setPreviewing(null)}
          />
        )}
        <div className="composer-row">
          <textarea
            ref={ref}
            value={text}
            rows={1}
            placeholder={
              busy
                ? `${providerName} is working. Enter queues your message, Ctrl+Enter sends it now, Esc stops.`
                : paused
                  ? `Paused. ${providerName} won't answer; what you write is kept until you resume.`
                  : started
                    ? `Reply to ${providerName}`
                    : `Message ${providerName}. Type @ to add a file, / for commands.`
            }
            aria-label="Message"
            title="Enter sends, Shift+Enter starts a new line"
            data-testid="composer"
            onChange={(e) => {
              setText(e.target.value);
              setMention(mentionAt(e.target.value, e.target.selectionStart));
              setActive(0);
            }}
            onPaste={(e) => {
              const files = [...e.clipboardData.files];
              if (!files.length) return;
              e.preventDefault();
              void attach(files);
            }}
            onKeyDown={(e) => {
              if (e.key === ' ' && e.ctrlKey && e.shiftKey) {
                e.preventDefault();
                dictation.toggle();
                return;
              }
              if (commandOpen && commandMatches.length > 0) {
                const n = commandMatches.length;
                if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                  e.preventDefault();
                  setActive((a) => (a + (e.key === 'ArrowDown' ? 1 : n - 1)) % n);
                  return;
                }
                const c = commandMatches[Math.min(active, n - 1)]!;
                // Enter on a command already typed in full sends it; otherwise Enter or Tab fills it in.
                if (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey && text.trim() !== `/${c.name}`)) {
                  e.preventDefault();
                  pickCommand(c);
                  return;
                }
                if (e.key === 'Escape') {
                  e.preventDefault();
                  setCommandsAway(true);
                  return;
                }
              }
              if (mention && matches.length > 0) {
                if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                  e.preventDefault();
                  setActive((a) => (a + (e.key === 'ArrowDown' ? 1 : matches.length - 1)) % matches.length);
                  return;
                }
                if (e.key === 'Enter' || e.key === 'Tab') {
                  e.preventDefault();
                  pick(matches[active] ?? matches[0]!);
                  return;
                }
                if (e.key === 'Escape') {
                  e.preventDefault();
                  setMention(null);
                  return;
                }
              }
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                void send(e.ctrlKey);
              } else if (e.key === 'Escape' && busy) {
                e.preventDefault();
                onInterrupt();
              }
            }}
          />
          <div className="send-slot">
            <DictateButton d={dictation} />
            {busy ? (
              <>
                <button
                  type="button"
                  className="secondary send-button"
                  onClick={onInterrupt}
                  aria-label="Stop"
                  title="Stop (Esc)"
                  data-testid="stop"
                >
                  <Icon name="stop" size={14} />
                </button>
                {(text.trim() || pending.length > 0) && (
                  <>
                    <button
                      type="button"
                      className="secondary send-button"
                      onClick={() => void send(true)}
                      aria-label="Send now"
                      title={`Stop ${providerName} and send this now (Ctrl+Enter)`}
                      data-testid="send-now"
                    >
                      <Icon name="bolt" size={14} />
                    </button>
                    <button
                      type="button"
                      className="send-button"
                      onClick={() => void send()}
                      aria-label="Queue"
                      title={`Queue it: sent when ${providerName} finishes (Enter)`}
                      data-testid="queue-send"
                    >
                      <Icon name="list" size={15} />
                    </button>
                  </>
                )}
              </>
            ) : (
              <button
                type="button"
                className="send-button"
                onClick={() => void send()}
                disabled={!text.trim() && pending.length === 0}
                aria-label="Send"
                title="Send (Enter)"
                data-testid="send"
              >
                <Icon name="send" size={15} />
              </button>
            )}
          </div>
        </div>
      </div>
      <div className="chat-controls">
        <button
          type="button"
          className="ghost small icon-only attach-button"
          onClick={pickFiles}
          aria-label="Attach files"
          title="Attach files. You can also paste an image or drop files here."
          data-testid="attach"
        >
          <Icon name="plus" size={17} />
        </button>
        <span className="spacer" />
        {controls}
        {meter}
      </div>
    </div>
  );
}

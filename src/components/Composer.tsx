import { memo, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { formatChatHotlink, resolveChatCandidates, type ChatCandidate } from '../../electron/shared/chat-resolver';
import { MAX_MESSAGE_FILES, type AttachmentInfo, type SlashCommandInfo } from '../../electron/shared/types';
import { api, unwrap } from '../api';
import { fuzzyScore } from '../fuzzy';
import { chatPageOf, onQuote, withQuote } from '../chat/quote';
import { useRedactor } from '../recording';
import { chatDraftKey, useDraft } from './useDraft';
import { Icon, MODEL_NAMES, ModelDot } from './Icon';
import { FullView, fileSize, useThumb } from './FilesPane';
import { DictateButton, DictationProblem, insertDictation, useDictation } from './Dictation';
import { AddSomethingPopover, UseSkillDialog } from './chat20/ChatPopups';
import { startedWith } from '../starters';
import './composer-tools.css';

const MAX_FILES = MAX_MESSAGE_FILES;
/** A send that is still on its way after this shows it. */
const SLOW_SEND_MS = 600;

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
const draftListeners = new Set<(chatId: number) => void>();

/**
 * Puts a file already saved for a chat (a device screenshot, a file from the Brain) into its message
 * box, to go with the next message. False when the box already holds as many files as a message
 * can take, so the caller can say so.
 */
export async function addToComposer(chatId: number, item: AttachmentInfo): Promise<boolean> {
  const cur = await draftOf(chatId, item.id);
  if (cur.some((x) => x.id === item.id)) return true;
  if (cur.length >= MAX_MESSAGE_FILES) return false;
  storeDraft(chatId, [...cur, item]);
  for (const l of draftListeners) l(chatId);
  return true;
}

/**
 * A box's waiting files. When it hasn't opened since Nightport started they are only saved ids:
 * they are loaded first, so a new one joins them instead of replacing them.
 */
async function draftOf(chatId: number, except?: number): Promise<Pending[]> {
  if (!drafts.has(chatId)) {
    const ids = savedDraftIds(chatId).filter((id) => id !== except);
    const saved = ids.length ? await unwrap(api.attachments.unsent({ chatId, ids })).catch(() => []) : [];
    if (!drafts.has(chatId)) storeDraft(chatId, saved);
  }
  return drafts.get(chatId) ?? [];
}

/** Whether a chat's message box can take another file, and the names of those already in it. */
export async function composerRoom(chatId: number): Promise<{ room: boolean; names: string[] }> {
  const cur = await draftOf(chatId);
  return { room: cur.length < MAX_MESSAGE_FILES, names: cur.map((a) => a.name) };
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
  const shown = useRedactor().path(file.name);
  const body = (
    <>
      {thumb ? <img className="recording-cover" src={thumb} alt="" /> : <Icon name="file" size={14} />}
      <span className="label">{shown}</span>
      <span className="file-size">{fileSize(file.size)}</span>
    </>
  );
  return (
    <li className="attach-chip" title={`${shown}, ${fileSize(file.size)}`}>
      {thumb ? (
        <button
          type="button"
          className="attach-chip-main"
          title={`Preview ${shown}`}
          onClick={() => onPreview(file, thumb)}
          data-testid={`pending-preview-${file.id}`}
        >
          {body}
        </button>
      ) : (
        body
      )}
      <button type="button" className="ghost icon-only" aria-label={`Remove ${shown}`} onClick={onRemove}>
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
  /** The page is open beside the chat (See it running). */
  looking?: boolean;
  providerName: string;
  /** The chat's model, effort and permission pickers, in the row under the text. */
  controls?: ReactNode;
  /** The context ring, after the pickers. */
  meter?: ReactNode;
  /** Text to put in the box, below what I'd typed, with a counter so the same text can come again. */
  fill?: { text: string; n: number } | null;
  /** Visible chats for the two-tier @ chat picker (never dispatches). */
  chatCandidates?: readonly ChatCandidate[];
  currentFolderId?: number | null;
  currentFolderName?: string | null;
  currentProjectId?: number;
  currentProjectName?: string | null;
  /** Sends, or, while the model works, queues it for when the turn ends. */
  onSend(text: string, attachmentIds: number[]): Promise<boolean>;
  /** Stops the running turn and sends this at once. */
  onSendNow(text: string, attachmentIds: number[]): Promise<boolean>;
  onInterrupt(): void;
  onError(message: string): void;
  /** Settings, at one part of it (its id). */
  onOpenSettings(at: string): void;
  /** My last message here: the Up arrow in an empty box brings it back. */
  lastSent?(): string | null;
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

export const Composer = memo(function Composer({
  chatId,
  cwd,
  busy,
  paused,
  started,
  looking = false,
  providerName,
  controls,
  meter,
  fill,
  chatCandidates,
  currentFolderId = null,
  currentFolderName = null,
  currentProjectId = 0,
  currentProjectName = null,
  onSend,
  onSendNow,
  onInterrupt,
  onError,
  onOpenSettings,
  lastSent,
}: Props) {
  // Recording mode: the @ list shows stand-ins; what a pick puts in the box is still the real link.
  const rec = useRedactor();
  // What I've typed and not sent is kept per chat (useDraft.ts).
  const [text, setText] = useDraft(chatDraftKey(chatId));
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
  // A file added from elsewhere (the Device panel's Send frame to chat) shows at once.
  useEffect(() => {
    const l = (cid: number) => {
      if (cid === chatRef.current) setPendingState(drafts.get(cid) ?? []);
    };
    draftListeners.add(l);
    return () => {
      draftListeners.delete(l);
    };
  }, []);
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
  // The same commands the router takes (electron/router/router.ts): "//" or "/2" opens no list.
  const typingCommand = /^\/((?:[A-Za-z][\w:.-]*)?)$/.exec(text);
  const [commands, setCommands] = useState<SlashCommandInfo[]>([]);
  const [commandsAway, setCommandsAway] = useState(false);
  const [addMenuOpen, setAddMenuOpen] = useState(false);
  const [skillsOpen, setSkillsOpen] = useState(false);
  const addBtnRef = useRef<HTMLButtonElement>(null);
  const commandOpen = Boolean(typingCommand) && !commandsAway;
  useEffect(() => {
    if (!commandOpen && !skillsOpen) return;
    void unwrap(api.chats.commands({ chatId }))
      .then(setCommands)
      .catch(() => setCommands([]));
  }, [commandOpen, skillsOpen, chatId]);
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
  const dictation = useDictation(
    (words) => {
      const box = ref.current;
      const caret = box && document.activeElement === box ? box.selectionStart : textRef.current.length;
      const next = insertDictation(textRef.current, caret, words);
      setText(next.text);
      requestAnimationFrame(() => {
        ref.current?.focus();
        ref.current?.setSelectionRange(next.caret, next.caret);
      });
    },
    onError,
    chatId,
  );
  // A press on the mic's buttons, or its keys: the box has the focus after it, so I can type on while it
  // records and the same keys stop it. Its caret stays where it was.
  const backToBox = () => ref.current?.focus();
  useEffect(() => {
    if (!fill) return;
    const typed = textRef.current.trimEnd();
    if (!typed.endsWith(fill.text)) setText(typed ? `${typed}\n\n${fill.text}` : fill.text);
    ref.current?.focus();
  }, [fill?.n]); // eslint-disable-line react-hooks/exhaustive-deps
  // Reply to an answer, or to words picked out of one, on this chat's page: the quote goes in below
  // what I'd typed, and the caret waits after it.
  useEffect(
    () =>
      onQuote(({ text: words, from }) => {
        const page = chatPageOf(ref.current);
        if (!page || page !== chatPageOf(from)) return;
        const next = withQuote(textRef.current, words);
        setText(next);
        requestAnimationFrame(() => {
          const box = ref.current;
          if (!box) return;
          box.focus();
          box.setSelectionRange(next.length, next.length);
          box.scrollTop = box.scrollHeight;
        });
      }),
    [setText],
  );

  /** Files on their way in: a message sent meanwhile waits for them instead of going without. */
  const attaching = useRef(0);
  const [attachingNow, setAttachingNow] = useState(0);
  /** A send on its way: a second Enter doesn't send it twice. */
  const sending = useRef(false);
  /** A send that takes a while (a helper's own folder, a PC with everything running): the button says so. */
  const [slowSend, setSlowSend] = useState(false);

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
    attaching.current++;
    setAttachingNow(attaching.current);
    try {
      const withPath = files.filter((f) => api.files.pathForFile(f));
      // Each one shows as soon as it's in, so one that fails takes none of the others with it.
      const add = (a: Pending[]) => setPendingFor(cid, (cur) => [...cur, ...a]);
      if (withPath.length) add(await unwrap(api.attachments.addFiles(cid, withPath)));
      for (const f of files.filter((x) => !withPath.includes(x))) {
        const data = new Uint8Array(await f.arrayBuffer());
        // A clipboard image has no name of its own: a screenshot for a quick fix, kept a week, not filed.
        const pasted = !f.name || f.name === 'image.png';
        const name = pasted ? `pasted image.${f.type.split('/')[1] || 'png'}` : f.name;
        add([await unwrap(api.attachments.addData({ chatId: cid, name, data, temp: pasted || undefined }))]);
      }
    } catch (e) {
      report(e);
    } finally {
      attaching.current--;
      setAttachingNow(attaching.current);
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

  const canSnipScreen = Boolean(api.attachments.canSnipScreen);
  const [waitingSnip, setWaitingSnip] = useState(false);
  const snipAliveRef = useRef(true);
  const snipTokenRef = useRef<string | null>(null);
  useEffect(() => {
    snipAliveRef.current = true;
    return () => {
      snipAliveRef.current = false;
      const ownToken = snipTokenRef.current;
      snipTokenRef.current = null;
      if (ownToken) void api.attachments.cancelSnip({ token: ownToken }).catch(() => undefined);
    };
  }, []);

  const startScreenSnip = () => {
    if (!canSnipScreen || waitingSnip) return;
    const cid = chatId;
    const token =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `snip-${cid}-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    snipTokenRef.current = token;
    setWaitingSnip(true);
    void unwrap(api.attachments.snipScreen({ chatId: cid, token }))
      .then((added) => {
        if (snipTokenRef.current === token) snipTokenRef.current = null;
        if (!snipAliveRef.current) return;
        setWaitingSnip(false);
        if (added) setPendingFor(cid, (cur) => [...cur, added]);
      })
      .catch((e) => {
        if (snipTokenRef.current === token) snipTokenRef.current = null;
        if (snipAliveRef.current) setWaitingSnip(false);
        report(e);
      });
  };

  const cancelScreenSnip = () => {
    const ownToken = snipTokenRef.current;
    snipTokenRef.current = null;
    setWaitingSnip(false);
    if (ownToken) void api.attachments.cancelSnip({ token: ownToken }).catch(() => undefined);
  };

  const prevTextLenRef = useRef(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const prevLen = prevTextLenRef.current;
    prevTextLenRef.current = text.length;
    if (!text) {
      el.style.height = '';
      return;
    }
    // Batch auto-grow in rAF so rapid keystrokes never force synchronous layout reflow mid-input;
    // when text grows we only resize if content actually overflows the current height.
    const raf = requestAnimationFrame(() => {
      if (text.length >= prevLen) {
        if (el.scrollHeight > el.clientHeight + 1) {
          el.style.height = `${Math.min(el.scrollHeight, 280)}px`;
        }
      } else {
        el.style.height = 'auto';
        el.style.height = `${Math.min(el.scrollHeight, 280)}px`;
      }
    });
    return () => cancelAnimationFrame(raf);
  }, [text]);

  // A new chat I've started writing in isn't an empty one: Nightport keeps it, and the draft with it.
  const hasDraft = !started && Boolean(text.trim());
  useEffect(() => {
    if (!started) void api.chats.setDraft({ id: chatId, draft: hasDraft }).catch(() => undefined);
  }, [chatId, started, hasDraft]);

  useEffect(() => {
    ref.current?.focus();
    setFiles(null);
  }, [chatId]);

  // Asked again each time the list opens (the last one shows meanwhile): files come and go as a chat works.
  const mentioning = mention !== null;
  useEffect(() => {
    if (!mentioning) return;
    let live = true;
    unwrap(api.files.list({ chatId }))
      .then((f) => live && setFiles(f))
      .catch(() => live && setFiles((cur) => cur ?? []));
    return () => {
      live = false;
    };
  }, [mentioning, chatId]);
  // The row the arrow keys reach stays in sight; one under the pointer is already.
  const byKey = useRef(false);
  const lists = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!byKey.current) return;
    byKey.current = false;
    lists.current?.querySelector('.mention-list [aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  const fileMatches = useMemo(() => {
    if (!mention || !files) return [];
    return files
      .map((f) => ({ f, s: fuzzyScore(mention.query, f) }))
      .filter((x): x is { f: string; s: number } => x.s !== null)
      .sort((a, b) => a.s - b.s)
      .slice(0, 8)
      .map((x) => x.f);
  }, [mention, files]);

  const chatTiers = useMemo(() => {
    if (!mention || !chatCandidates?.length) return null;
    const resolved = resolveChatCandidates(
      mention.query,
      {
        activeChatId: chatId,
        currentFolderId,
        currentFolderName,
        currentProjectId,
        currentProjectName,
      },
      chatCandidates,
    );
    return {
      ...resolved,
      current: resolved.current.slice(0, 6),
      other: resolved.other.slice(0, 6),
    };
  }, [mention, chatCandidates, chatId, currentFolderId, currentFolderName, currentProjectId, currentProjectName]);

  type MentionOption = { kind: 'chat'; chat: ChatCandidate } | { kind: 'file'; file: string };
  const mentionOptions = useMemo<MentionOption[]>(() => {
    const out: MentionOption[] = [];
    if (chatTiers) {
      for (const chat of chatTiers.current) out.push({ kind: 'chat', chat });
      for (const chat of chatTiers.other) out.push({ kind: 'chat', chat });
    }
    for (const file of fileMatches) out.push({ kind: 'file', file });
    return out;
  }, [chatTiers, fileMatches]);

  const insert = (value: string, start: number, end: number) => {
    const next = `${text.slice(0, start)}${value}${text.slice(end)}`;
    setText(next);
    const caret = start + value.length;
    requestAnimationFrame(() => {
      ref.current?.setSelectionRange(caret, caret);
      ref.current?.focus();
    });
  };

  const pickOption = (opt: MentionOption) => {
    if (!mention) return;
    const caret = ref.current?.selectionStart ?? text.length;
    const token =
      opt.kind === 'chat' ? formatChatHotlink(opt.chat.chatId, opt.chat.title) : `@${quoteIfNeeded(opt.file)}`;
    insert(`${token} `, mention.start, caret);
    setMention(null);
  };

  /** Sends (or queues, while the model works); `now` stops the running turn and sends at once. */
  const send = async (now = false) => {
    if (sending.current) return;
    if (attaching.current) {
      onError('Your file is still being added. Press Enter again in a moment.');
      return;
    }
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
    const ids = pending.map((p) => p.id);
    const before = text;
    sending.current = true;
    const slow = setTimeout(() => setSlowSend(true), SLOW_SEND_MS);
    try {
      if (await (now && busy ? onSendNow : onSend)(t, ids)) {
        // What I typed or added while it was on its way stays in the box.
        if (textRef.current === before) setText('');
        else if (textRef.current.startsWith(before)) setText(textRef.current.slice(before.length).trimStart());
        setPending((cur) => cur.filter((p) => !ids.includes(p.id)));
        setMention(null);
      }
    } finally {
      clearTimeout(slow);
      setSlowSend(false);
      sending.current = false;
    }
  };

  /** Files from inside the working folder become @ mentions; anything else is attached. */
  const onDrop = (e: DragEvent) => {
    setDragging(false);
    const dropped = [...(e.dataTransfer?.files ?? [])];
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
  const dropNow = useRef(onDrop);
  dropNow.current = onDrop;
  // Anywhere on the chat's page takes a dropped file, not only the box.
  useEffect(() => {
    const page = chatPageOf(ref.current);
    if (!(page instanceof HTMLElement)) return;
    const over = (e: DragEvent) => {
      if (!e.dataTransfer?.types.includes('Files')) return;
      e.preventDefault();
      setDragging(true);
    };
    const leave = (e: DragEvent) => {
      if (!page.contains(e.relatedTarget as Node | null)) setDragging(false);
    };
    const drop = (e: DragEvent) => dropNow.current(e);
    page.addEventListener('dragover', over);
    page.addEventListener('dragleave', leave);
    page.addEventListener('drop', drop);
    return () => {
      page.removeEventListener('dragover', over);
      page.removeEventListener('dragleave', leave);
      page.removeEventListener('drop', drop);
    };
  }, []);

  return (
    <div className="composer" ref={lists}>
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
                {c.source !== 'nightport' && (
                  <span className="command-source">{c.source === 'skill' ? 'Skill' : 'Claude Code'}</span>
                )}
              </button>
            </li>
          ))}
        </ul>
      )}
      {mention && mentionOptions.length > 0 && (
        <ul className="mention-list" role="listbox" aria-label="Chats and files" data-testid="mention-list">
          {chatTiers && chatTiers.current.length > 0 && (
            <>
              <li className="mention-tier-head" role="presentation" data-testid="mention-tier-current">
                {rec.text(chatTiers.currentTierLabel)}
              </li>
              {chatTiers.current.map((chat, i) => (
                <li key={`chat:${chat.chatId}`} role="option" aria-selected={i === active}>
                  <button
                    type="button"
                    className={`row-main ${i === active ? 'selected' : ''}`}
                    onMouseEnter={() => setActive(i)}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      pickOption({ kind: 'chat', chat });
                    }}
                    data-testid={`mention-chat-${chat.chatId}`}
                  >
                    <span className="mention-chat-row">
                      <ModelDot provider={chat.provider} />
                      <span className="mention-chat-title">{rec.name(chat.title)}</span>
                      <span className="mention-chat-model">{chat.profileName ?? MODEL_NAMES[chat.provider]}</span>
                    </span>
                  </button>
                </li>
              ))}
            </>
          )}
          {chatTiers && chatTiers.other.length > 0 && (
            <>
              <li className="mention-tier-head" role="presentation" data-testid="mention-tier-other">
                Other folders
              </li>
              {chatTiers.other.map((chat, idx) => {
                const i = (chatTiers.current.length ?? 0) + idx;
                return (
                  <li key={`chat:${chat.chatId}`} role="option" aria-selected={i === active}>
                    <button
                      type="button"
                      className={`row-main ${i === active ? 'selected' : ''}`}
                      onMouseEnter={() => setActive(i)}
                      onMouseDown={(e) => {
                        e.preventDefault();
                        pickOption({ kind: 'chat', chat });
                      }}
                      data-testid={`mention-chat-${chat.chatId}`}
                    >
                      <span className="mention-chat-row">
                        <ModelDot provider={chat.provider} />
                        <span className="mention-chat-title">{rec.name(chat.title)}</span>
                        <span className="mention-chat-badge" data-testid={`mention-folder-${chat.chatId}`}>
                          {rec.name(chat.folderLabel)}
                        </span>
                        <span className="mention-chat-model">{chat.profileName ?? MODEL_NAMES[chat.provider]}</span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </>
          )}
          {fileMatches.length > 0 && (
            <>
              {chatTiers && (chatTiers.current.length > 0 || chatTiers.other.length > 0) && (
                <li className="mention-tier-head" role="presentation" data-testid="mention-tier-files">
                  Files
                </li>
              )}
              {fileMatches.map((f, idx) => {
                const offset = chatTiers ? chatTiers.current.length + chatTiers.other.length : 0;
                const i = offset + idx;
                return (
                  <li key={f} role="option" aria-selected={i === active}>
                    <button
                      type="button"
                      className={`row-main mono ${i === active ? 'selected' : ''}`}
                      onMouseEnter={() => setActive(i)}
                      onMouseDown={(e) => {
                        e.preventDefault();
                        pickOption({ kind: 'file', file: f });
                      }}
                    >
                      <Icon name="file" size={13} />
                      <span className="label">{rec.path(f)}</span>
                    </button>
                  </li>
                );
              })}
            </>
          )}
        </ul>
      )}
      <div
        className={`composer-box ${dragging ? 'dragging' : ''}`}
        onKeyDown={(e) => {
          if (e.key !== ' ' || !e.ctrlKey || !e.shiftKey) return;
          // From anywhere in this box, not from a menu or a picture opened over it.
          const from = e.target as Element;
          if (!e.currentTarget.contains(from) || from.closest('[role="dialog"], [role="menu"], [role="listbox"]'))
            return;
          // On a button, it would press that one too.
          e.preventDefault();
          // Held down it comes again and again: only the first one counts.
          if (e.repeat) return;
          dictation.toggle();
          backToBox();
        }}
      >
        {attachingNow > 0 && (
          <p className="attach-busy" role="status" data-testid="attaching">
            Adding your file...
          </p>
        )}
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
            name={rec.path(previewing.file.name)}
            size={fileSize(previewing.file.size)}
            preview={{ kind: 'image', dataUrl: previewing.dataUrl, size: previewing.file.size }}
            onError={onError}
            onClose={() => setPreviewing(null)}
          />
        )}
        <DictationProblem d={dictation} onFix={onOpenSettings} />
        {waitingSnip && (
          <div className="chat20-snip-bar" role="status" data-testid="waiting-screen-snip">
            <Icon name="image" size={14} />
            <span>Snip a piece of your screen. It will appear here once copied.</span>
            <button type="button" className="ghost small" onClick={cancelScreenSnip} data-testid="cancel-screen-snip">
              Stop waiting
            </button>
          </div>
        )}
        <div className="composer-row is-stacked">
          <textarea
            ref={ref}
            value={text}
            rows={1}
            placeholder={
              busy
                ? 'Add something while it works'
                : paused
                  ? `Paused. ${providerName} won't answer; what you write is kept until you resume.`
                  : started
                    ? looking
                      ? 'What should look different?'
                      : 'Write a message'
                    : `What do you want done?`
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
              // Cells or formatted text come with a picture of themselves: the words are what I copied.
              if (
                files.every((f) => f.type.startsWith('image/')) &&
                e.clipboardData.types.includes('text/html') &&
                e.clipboardData.getData('text/plain').trim()
              )
                return;
              e.preventDefault();
              void attach(files);
            }}
            onKeyDown={(e) => {
              if (commandOpen && commandMatches.length > 0) {
                const n = commandMatches.length;
                if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                  e.preventDefault();
                  byKey.current = true;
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
              if (mention && mentionOptions.length > 0) {
                if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                  e.preventDefault();
                  byKey.current = true;
                  setActive(
                    (a) => (a + (e.key === 'ArrowDown' ? 1 : mentionOptions.length - 1)) % mentionOptions.length,
                  );
                  return;
                }
                if (e.key === 'Enter' || e.key === 'Tab') {
                  e.preventDefault();
                  pickOption(mentionOptions[Math.min(active, mentionOptions.length - 1)]!);
                  return;
                }
                if (e.key === 'Escape') {
                  e.preventDefault();
                  setMention(null);
                  return;
                }
              }
              if (e.key === 'ArrowUp' && !text && !e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey) {
                const mine = lastSent?.();
                if (!mine) return;
                e.preventDefault();
                setText(mine);
                requestAnimationFrame(() => ref.current?.setSelectionRange(mine.length, mine.length));
                return;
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
          {/* Inside the box, under the text: + and what answers on the left, the microphone and send on the
              right. In a narrow pane the pickers get a line of their own. */}
          <div className="composer-tools">
            <span className="chat20-chip-wrap">
              <button
                ref={addBtnRef}
                type="button"
                className="chat20-chip attach-button"
                aria-haspopup="dialog"
                aria-expanded={addMenuOpen}
                aria-label="Add something"
                title="Add a file, picture, chat, or skill. You can also paste an image, drop files, or type @ and /."
                onClick={() => setAddMenuOpen((v) => !v)}
                data-testid="attach"
              >
                <Icon name="plus" size={15} />
                <span>Add</span>
              </button>
              {addMenuOpen && (
                <AddSomethingPopover
                  anchor={addBtnRef.current}
                  onAttachFiles={pickFiles}
                  onScreenPick={canSnipScreen ? startScreenSnip : undefined}
                  onLinkChat={() => {
                    const box = ref.current;
                    const cur = textRef.current;
                    const prefix = cur && !/\s$/.test(cur) ? `${cur} @` : `${cur}@`;
                    setText(prefix);
                    setMention(mentionAt(prefix, prefix.length));
                    setActive(0);
                    requestAnimationFrame(() => {
                      box?.focus();
                      box?.setSelectionRange(prefix.length, prefix.length);
                    });
                  }}
                  onOpenSkills={() => setSkillsOpen(true)}
                  onClose={(giveBack) => {
                    setAddMenuOpen(false);
                    if (giveBack) addBtnRef.current?.focus();
                  }}
                />
              )}
            </span>
            {skillsOpen && (
              <UseSkillDialog
                commands={commands}
                onPickSkill={(skillName) => {
                  const next = startedWith(skillName, textRef.current);
                  setText(next);
                  requestAnimationFrame(() => {
                    ref.current?.focus();
                    ref.current?.setSelectionRange(next.length, next.length);
                  });
                }}
                onClose={() => {
                  setSkillsOpen(false);
                  ref.current?.focus();
                }}
              />
            )}
            <div className="chat-controls">
              {controls}
              {meter}
            </div>
            <div className="send-slot">
              <DictateButton d={dictation} onUsed={backToBox} />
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
                    <Icon name="stop" size={18} />
                  </button>
                  {(text.trim() || pending.length > 0) && (
                    <>
                      <button
                        type="button"
                        className="ghost send-button has-word send-now-button"
                        onClick={() => void send(true)}
                        aria-label="Send now"
                        title={`Stop ${providerName} and send this now (Ctrl+Enter)`}
                        data-testid="send-now"
                      >
                        <Icon name="bolt" size={14} />
                        <span className="send-word">Send now</span>
                      </button>
                      <button
                        type="button"
                        className="send-button has-word"
                        onClick={() => void send()}
                        aria-label="Queue"
                        title={`Queue it: sent when ${providerName} finishes (Enter)`}
                        data-testid="queue-send"
                      >
                        <Icon name="list" size={15} />
                        <span className="send-word">Queue</span>
                      </button>
                    </>
                  )}
                </>
              ) : (
                <button
                  type="button"
                  className="send-button"
                  onClick={() => void send()}
                  disabled={slowSend || (!text.trim() && pending.length === 0)}
                  aria-label={slowSend ? 'Sending' : 'Send'}
                  title={slowSend ? 'Sending...' : 'Send (Enter)'}
                  data-testid="send"
                >
                  {slowSend ? (
                    <span className="dictate-spinner on-brand" aria-hidden="true" />
                  ) : (
                    <Icon name="send" size={15} />
                  )}
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
});

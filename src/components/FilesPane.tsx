import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { AttachmentInfo, ChatFileEntry, ChatFiles, FilePreview, LinkedNote } from '../../electron/shared/types';
import { api, unwrap } from '../api';
import { formatWhen } from '../format';
import { KIND_LABELS, isoForFormat } from '../vault';
import { Icon } from './Icon';
import { Markdown } from './Markdown';
import { Menu, type MenuItem } from './Menu';

export { SaveSnippetContext } from './snippetContext';

/** Kept in step with OPENABLE in electron/chat/folders.ts: documents and images only. */
const OPENABLE = /\.(pdf|png|jpe?g|gif|webp|md|txt|csv|json|docx|xlsx|pptx)$/i;
const IMAGE = /\.(png|jpe?g|gif|webp|svg)$/i;
/** Files whose contents can be copied as plain text on hover. */
const BINARY_FILE =
  /\.(png|jpe?g|gif|webp|ico|bmp|pdf|docx|xlsx|pptx|zip|7z|tar|gz|exe|dll|bin|woff2?|ttf|otf|mp3|mp4|wav|mov)$/i;

function isTextPreview(p: FilePreview): p is Extract<FilePreview, { kind: 'markdown' | 'text' | 'html' }> {
  return p.kind === 'markdown' || p.kind === 'text' || p.kind === 'html';
}

export function fileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} bytes`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

const thumbs = new Map<string, Promise<string | null>>();

/** A small preview of an attached image, loaded once per file. */
function useThumb(chatId: number, a: AttachmentInfo): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!IMAGE.test(a.name) || a.size > 10 * 1024 * 1024) return;
    const key = `${chatId}:${a.path}`;
    let p = thumbs.get(key);
    if (!p) {
      p = unwrap(api.chatFiles.preview({ chatId, path: a.path }))
        .then((v) => (v.kind === 'image' ? v.dataUrl : null))
        .catch(() => null);
      thumbs.set(key, p);
    }
    let live = true;
    void p.then((v) => live && setUrl(v));
    return () => {
      live = false;
    };
  }, [chatId, a.path, a.name, a.size]);
  return url;
}

/** An attached file on a sent message. Opens it in the Files panel. */
export function AttachmentChip({
  chatId,
  attachment,
  onOpen,
}: {
  chatId: number;
  attachment: AttachmentInfo;
  onOpen(path: string): void;
}) {
  const thumb = useThumb(chatId, attachment);
  return (
    <button
      type="button"
      className="attach-chip sent"
      title={`${attachment.name}, ${fileSize(attachment.size)}. Show it in Files.`}
      onClick={() => onOpen(attachment.path)}
      data-testid={`attachment-${attachment.id}`}
    >
      {thumb ? <img src={thumb} alt="" /> : <Icon name={IMAGE.test(attachment.name) ? 'image' : 'file'} size={14} />}
      <span className="label">{attachment.name}</span>
    </button>
  );
}

function FileList({
  chatId,
  entries,
  selected,
  empty,
  onSelect,
  onError,
  testId,
}: {
  chatId: number;
  entries: ChatFileEntry[];
  selected: string | null;
  empty: string;
  onSelect(path: string): void;
  onError(message: string): void;
  testId: string;
}) {
  const report = (e: unknown) => onError(e instanceof Error ? e.message : String(e));
  const [copiedPath, setCopiedPath] = useState<string | null>(null);
  const copyTimer = useRef<number | null>(null);
  useEffect(
    () => () => {
      if (copyTimer.current !== null) window.clearTimeout(copyTimer.current);
    },
    [],
  );

  const copyEntry = async (e: ChatFileEntry) => {
    try {
      const p = await unwrap(api.chatFiles.preview({ chatId, path: e.path }));
      if (!isTextPreview(p)) {
        onError(`Can't copy text from ${e.name}.`);
        return;
      }
      await navigator.clipboard.writeText(p.text);
      setCopiedPath(e.path);
      if (copyTimer.current !== null) window.clearTimeout(copyTimer.current);
      copyTimer.current = window.setTimeout(() => setCopiedPath(null), 1500);
    } catch (err) {
      report(err);
    }
  };

  /** A file's own menu: Show in folder first (11.6), then Copy contents and Open in its app. */
  const menu = (e: ChatFileEntry): MenuItem[] => [
    {
      id: 'reveal',
      label: 'Show in folder',
      icon: 'folder',
      testId: `file-reveal-${e.name}`,
      run: () => void unwrap(api.chatFiles.reveal({ chatId, path: e.path })).catch(report),
    },
    ...(!BINARY_FILE.test(e.name)
      ? [
          {
            id: 'copy',
            label: 'Copy contents',
            icon: 'copy' as const,
            testId: `file-menu-copy-${e.name}`,
            run: () => void copyEntry(e),
          },
        ]
      : []),
    ...(OPENABLE.test(e.name)
      ? [
          {
            id: 'open',
            label: 'Open in its app',
            icon: 'external' as const,
            run: () => void unwrap(api.chatFiles.open({ chatId, path: e.path })).catch(report),
          },
        ]
      : []),
  ];
  return (
    <ul className="file-list" data-testid={testId}>
      {entries.map((e) => {
        const isCopied = copiedPath === e.path;
        const canCopy = !BINARY_FILE.test(e.name);
        return (
          <li key={e.path} className={`row ${selected === e.path ? 'selected' : ''}${isCopied ? ' copied' : ''}`}>
            <button
              type="button"
              className="row-main"
              onClick={() => onSelect(e.path)}
              title={`${e.path}\n${fileSize(e.size)}, changed ${formatWhen(e.modifiedAt.replace('T', ' ').slice(0, 19)).toLowerCase()}`}
            >
              <Icon name={IMAGE.test(e.name) ? 'image' : 'file'} size={14} />
              <span className="label">{e.path.split('/').slice(1).join('/')}</span>
              <span className="file-size">{fileSize(e.size)}</span>
            </button>
            <span className="row-action">
              {canCopy && (
                <button
                  type="button"
                  className={`ghost small icon-only file-copy-btn${isCopied ? ' is-copied' : ''}`}
                  aria-label={isCopied ? `Copied ${e.name}` : `Copy ${e.name}`}
                  title={isCopied ? 'Copied' : `Copy contents of ${e.name}`}
                  onClick={() => void copyEntry(e)}
                  data-testid={`file-copy-${e.name}`}
                >
                  <Icon name={isCopied ? 'check' : 'copy'} size={13} />
                </button>
              )}
              <Menu label={`More for ${e.name}`} items={menu(e)} testId={`file-menu-${e.name}`} />
            </span>
          </li>
        );
      })}
      {entries.length === 0 && <li className="hint">{empty}</li>}
    </ul>
  );
}

/**
 * A file over the whole window: an image fitted (click for actual size), or a document, text or
 * page at reading width. Esc or the close button returns.
 */
function FullView({
  name,
  size,
  preview,
  onError,
  onClose,
}: {
  name: string;
  size: string;
  preview: FilePreview;
  onError(message: string): void;
  onClose(): void;
}) {
  const [actual, setActual] = useState(false);
  const [copiedText, setCopiedText] = useState(false);
  const closeRef = useRef<HTMLButtonElement>(null);
  const copyTimer = useRef<number | null>(null);
  useEffect(
    () => () => {
      if (copyTimer.current !== null) window.clearTimeout(copyTimer.current);
    },
    [],
  );
  const copyFull = () => {
    if (!isTextPreview(preview)) return;
    void navigator.clipboard
      .writeText(preview.text)
      .then(() => {
        setCopiedText(true);
        if (copyTimer.current !== null) window.clearTimeout(copyTimer.current);
        copyTimer.current = window.setTimeout(() => setCopiedText(false), 1500);
      })
      .catch((e: unknown) => onError(e instanceof Error ? e.message : String(e)));
  };
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      before?.focus();
    };
  }, [onClose]);
  return createPortal(
    <div
      className="fullview"
      role="dialog"
      aria-modal="true"
      aria-label={`${name}, full screen`}
      data-testid="file-fullview"
    >
      <header className="fullview-head">
        <span className="label mono">{name}</span>
        <span className="small-label">{size}</span>
        <span className="spacer" />
        {preview.kind === 'image' && (
          <button type="button" className="ghost small" onClick={() => setActual((a) => !a)}>
            <Icon name="fit" size={13} />
            {actual ? 'Fit to window' : 'Actual size'}
          </button>
        )}
        {isTextPreview(preview) && (
          <button type="button" className="ghost small" onClick={copyFull} data-testid="file-fullview-copy">
            <Icon name={copiedText ? 'check' : 'copy'} size={13} />
            {copiedText ? 'Copied' : 'Copy'}
          </button>
        )}
        <button
          ref={closeRef}
          type="button"
          className="ghost small icon-only"
          aria-label="Close full screen"
          onClick={onClose}
        >
          <Icon name="x" size={15} />
        </button>
      </header>
      <div
        className={`fullview-body ${preview.kind === 'image' ? 'image' : ''} ${actual ? 'actual' : ''}`}
        onClick={(e) => {
          if (e.target === e.currentTarget) onClose();
        }}
      >
        {preview.kind === 'image' && (
          <img
            src={preview.dataUrl}
            alt={name}
            onClick={() => setActual((a) => !a)}
            title={actual ? 'Click to fit' : 'Click for actual size'}
          />
        )}
        {preview.kind === 'markdown' && (
          <div className="fullview-doc">
            <Markdown text={preview.text} />
          </div>
        )}
        {preview.kind === 'text' && <pre className="fullview-doc fullview-text">{preview.text}</pre>}
        {preview.kind === 'html' && <iframe className="fullview-frame" title={name} sandbox="" srcDoc={preview.text} />}
      </div>
    </div>,
    document.body,
  );
}

function Preview({
  chatId,
  path,
  preview,
  onOpenNote,
  onError,
}: {
  chatId: number;
  path: string;
  preview: FilePreview;
  onOpenNote(path: string): void;
  onError(message: string): void;
}) {
  const name = path.split('/').pop() ?? path;
  const report = (e: unknown) => onError(e instanceof Error ? e.message : String(e));
  const [copied, setCopied] = useState<string | null>(null);
  const [copiedText, setCopiedText] = useState(false);
  const [full, setFull] = useState(false);
  const copyTimer = useRef<number | null>(null);
  useEffect(() => {
    setCopied(null);
    setCopiedText(false);
    setFull(false);
  }, [path]);
  useEffect(
    () => () => {
      if (copyTimer.current !== null) window.clearTimeout(copyTimer.current);
    },
    [],
  );
  const canFull =
    preview.kind === 'image' || preview.kind === 'markdown' || preview.kind === 'text' || preview.kind === 'html';
  const canCopyText = isTextPreview(preview);
  const copyPreviewText = () => {
    if (!isTextPreview(preview)) return;
    void navigator.clipboard
      .writeText(preview.text)
      .then(() => {
        setCopiedText(true);
        if (copyTimer.current !== null) window.clearTimeout(copyTimer.current);
        copyTimer.current = window.setTimeout(() => setCopiedText(false), 1500);
      })
      .catch(report);
  };
  const toLibrary = () => void unwrap(api.chatFiles.moveToLibrary({ chatId, path })).then(setCopied).catch(report);
  return (
    <section className="preview" aria-label={`Preview of ${name}`} data-testid="file-preview">
      <div className="preview-head">
        <span className="label mono">{name}</span>
        <span className="small-label">{fileSize(preview.size)}</span>
      </div>
      <div className="preview-actions">
        {canCopyText && (
          <button
            type="button"
            className={`ghost small${copiedText ? ' is-copied' : ''}`}
            onClick={copyPreviewText}
            title={`Copy contents of ${name}`}
            data-testid="file-copy"
          >
            <Icon name={copiedText ? 'check' : 'copy'} size={13} />
            {copiedText ? 'Copied' : 'Copy'}
          </button>
        )}
        {canFull && (
          <button
            type="button"
            className="ghost small"
            onClick={() => setFull(true)}
            title="See it full screen (Esc closes)"
            data-testid="file-fullscreen"
          >
            <Icon name="fit" size={13} />
            Full screen
          </button>
        )}
        {path.startsWith('artifacts/') && (
          <button
            type="button"
            className="ghost small"
            title="Copy it into the library, with a link back to this chat"
            onClick={toLibrary}
            data-testid="move-to-library"
          >
            <Icon name="archive" size={13} />
            Move to library
          </button>
        )}
        {OPENABLE.test(name) && (
          <button
            type="button"
            className="ghost small"
            onClick={() => void unwrap(api.chatFiles.open({ chatId, path })).catch(report)}
            data-testid="file-open"
          >
            <Icon name="external" size={13} />
            Open
          </button>
        )}
        <button
          type="button"
          className="ghost small"
          onClick={() => void unwrap(api.chatFiles.reveal({ chatId, path })).catch(report)}
        >
          <Icon name="folder" size={13} />
          Show in folder
        </button>
      </div>
      {copied && (
        <p className="small-label" data-testid="library-copied">
          Copied to{' '}
          <button type="button" className="link" onClick={() => onOpenNote(copied)}>
            {copied}
          </button>
          , with a link back to this chat.
        </p>
      )}
      {preview.kind === 'markdown' && (
        <div className="preview-doc-wrap">
          <button
            type="button"
            className={`secondary small preview-copy-float${copiedText ? ' is-copied' : ''}`}
            onClick={copyPreviewText}
            aria-label={copiedText ? `Copied ${name}` : `Copy ${name}`}
            title={copiedText ? 'Copied' : `Copy contents of ${name}`}
            data-testid="file-copy-float"
          >
            <Icon name={copiedText ? 'check' : 'copy'} size={13} />
            {copiedText ? 'Copied' : 'Copy'}
          </button>
          <div className="preview-body">
            <Markdown text={preview.text} />
          </div>
        </div>
      )}
      {preview.kind === 'text' && (
        <div className="preview-doc-wrap">
          <button
            type="button"
            className={`secondary small preview-copy-float${copiedText ? ' is-copied' : ''}`}
            onClick={copyPreviewText}
            aria-label={copiedText ? `Copied ${name}` : `Copy ${name}`}
            title={copiedText ? 'Copied' : `Copy contents of ${name}`}
            data-testid="file-copy-float"
          >
            <Icon name={copiedText ? 'check' : 'copy'} size={13} />
            {copiedText ? 'Copied' : 'Copy'}
          </button>
          <pre className="tool-io preview-text">{preview.text}</pre>
        </div>
      )}
      {preview.kind === 'image' && (
        <button
          type="button"
          className="preview-image-button"
          onClick={() => setFull(true)}
          title="Click to see it full screen"
          data-testid="preview-image"
        >
          <img className="preview-image" src={preview.dataUrl} alt={name} />
        </button>
      )}
      {preview.kind === 'html' && (
        <>
          <iframe
            className="preview-frame"
            title={`Preview of ${name}`}
            sandbox=""
            srcDoc={preview.text}
            data-testid="html-preview"
          />
          <p className="small-label">Scripts and network are off in this preview.</p>
        </>
      )}
      {preview.kind === 'none' && <p className="muted">{preview.reason}</p>}
      {full && (
        <FullView
          name={name}
          size={fileSize(preview.size)}
          preview={preview}
          onError={onError}
          onClose={() => setFull(false)}
        />
      )}
    </section>
  );
}

interface Props {
  chatId: number;
  /** Changes whenever the chat may have written files (a turn finished, a tool ran). */
  refreshKey: string;
  /** A file to show, from a chip or a saved code block. */
  focus: string | null;
  /** A vault note outside the chat folder (research, a library copy). */
  onOpenNote(path: string): void;
  onError(message: string): void;
}

/** This chat's folder: what the models made and what I attached, with a preview. */
export function FilesPane({ chatId, refreshKey, focus, onOpenNote, onError }: Props) {
  const [listing, setListing] = useState<ChatFiles | null>(null);
  const [linked, setLinked] = useState<LinkedNote[]>([]);
  const [selected, setSelected] = useState<string | null>(focus);
  const [preview, setPreview] = useState<FilePreview | null>(null);
  const report = useCallback((e: unknown) => onError(e instanceof Error ? e.message : String(e)), [onError]);

  useEffect(() => {
    if (focus) setSelected(focus);
  }, [focus]);

  useEffect(() => {
    unwrap(api.chatFiles.list({ chatId })).then(setListing).catch(report);
    unwrap(api.chatFiles.linked({ chatId }))
      .then(setLinked)
      .catch(() => setLinked([]));
  }, [chatId, refreshKey, focus, report]);

  useEffect(() => {
    if (!selected) {
      setPreview(null);
      return;
    }
    let live = true;
    unwrap(api.chatFiles.preview({ chatId, path: selected }))
      .then((p) => live && setPreview(p))
      .catch(report);
    return () => {
      live = false;
    };
  }, [chatId, selected, refreshKey, report]);

  if (!listing) return <aside className="changes files-pane" data-testid="files-pane" />;
  const folderName = listing.folder.split(/[\\/]/).pop();

  return (
    <aside className="changes files-pane" data-testid="files-pane">
      <div className="changes-head">
        <div>
          <div className="branch-name">
            <Icon name="folder" size={14} />
            <span className="label">This chat's folder</span>
          </div>
          <div className="small-label label" title={listing.folder}>
            {folderName}
          </div>
        </div>
        <button
          type="button"
          className="ghost small"
          onClick={() => void unwrap(api.chatFiles.reveal({ chatId })).catch(report)}
          data-testid="open-chat-folder"
        >
          <Icon name="external" size={13} />
          Open folder
        </button>
        {listing?.notesRel && (
          <button
            type="button"
            className="ghost small"
            title="notes.md: your own notes on this chat, to read and edit here"
            onClick={() => onOpenNote(listing.notesRel!)}
            data-testid="chat-notes"
          >
            <Icon name="notes" size={13} />
            My notes
          </button>
        )}
      </div>

      <div className="section-title">
        <span>
          Made in this chat <span className="count">{listing.artifacts.length}</span>
        </span>
      </div>
      <FileList
        entries={listing.artifacts}
        selected={selected}
        onSelect={setSelected}
        empty="Nothing yet. Documents, mockups and diagrams the model makes for you land here."
        testId="artifact-list"
        chatId={chatId}
        onError={onError}
      />

      <div className="section-title">
        <span>
          Added by you <span className="count">{listing.files.length}</span>
        </span>
      </div>
      <FileList
        entries={listing.files}
        selected={selected}
        onSelect={setSelected}
        empty="Paste, drop or attach files in the message box."
        testId="attached-list"
        chatId={chatId}
        onError={onError}
      />

      {linked.length > 0 && (
        <>
          <div className="section-title">
            <span>
              Research and links <span className="count">{linked.length}</span>
            </span>
          </div>
          <ul className="file-list" data-testid="linked-list">
            {linked.map((n) => (
              <li key={n.path}>
                <button
                  type="button"
                  className="row-main"
                  onClick={() => onOpenNote(n.path)}
                  title={`${n.path}\n${KIND_LABELS[n.kind]}, changed ${formatWhen(isoForFormat(n.modifiedAt)).toLowerCase()}`}
                  data-testid={`linked-${n.kind}`}
                >
                  <Icon name={n.kind === 'research' ? 'search' : 'notes'} size={14} />
                  <span className="label">{n.title}</span>
                  <span className="file-size">{KIND_LABELS[n.kind]}</span>
                </button>
                {n.url && (
                  <button
                    type="button"
                    className="ghost small"
                    onClick={() => void unwrap(api.vault.openClaude({ path: n.path })).catch(report)}
                    data-testid="linked-open-claude"
                  >
                    <Icon name="external" size={13} />
                    Open in Claude
                  </button>
                )}
              </li>
            ))}
          </ul>
        </>
      )}

      {selected && preview && (
        <Preview chatId={chatId} path={selected} preview={preview} onOpenNote={onOpenNote} onError={onError} />
      )}
    </aside>
  );
}

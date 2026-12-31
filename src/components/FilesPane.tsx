import { useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { AttachmentInfo, ChatFileEntry, ChatFiles, FilePreview, LinkedNote } from '../../electron/shared/types';
import { opensInApp } from '../../electron/shared/file-kinds';
import { api, unwrap } from '../api';
import { useRedactor } from '../recording';
import { formatWhen } from '../format';
import { KIND_LABELS, isoForFormat } from '../vault';
import { Icon } from './Icon';
import { LoadFailed } from './LoadFailed';
import { DocumentPreview, MediaPlayer } from './DocumentPreview';
import { Menu, type MenuItem } from './Menu';
import { isRemote } from '../remote/bridge';
import { LinkFromContext } from './snippetContext';

export { SaveSnippetContext } from './snippetContext';

const IMAGE = /\.(png|jpe?g|gif|webp|svg)$/i;
/** Files whose contents can be copied as plain text on hover. */
const BINARY_FILE =
  /\.(png|jpe?g|gif|webp|ico|bmp|pdf|docx|xlsx|pptx|zip|7z|tar|gz|exe|dll|bin|woff2?|ttf|otf|mp3|mp4|wav|mov|webm|m4v|ogv|m4a|aac|ogg|opus|flac)$/i;

function isTextPreview(p: FilePreview): p is Extract<FilePreview, { kind: 'markdown' | 'text' | 'html' }> {
  return p.kind === 'markdown' || p.kind === 'text' || p.kind === 'html';
}

/** Stronger than the usual cover: a heading in a full-size screenshot could be made out through that one. */
const COVER = 'blur(40px) saturate(0.4)';

/** Said by a picture that is covered while recording. */
function CoveredNote() {
  return (
    <span className="small-label" data-testid="picture-covered">
      Recording mode is on, so the picture is covered.
    </span>
  );
}

/** A file's name from its viewer path (artifacts/x.md, or a full Windows or POSIX path). */
export const fileName = (p: string) => p.split(/[\\/]/).pop() || p;

/**
 * A file's menu, the same everywhere (a step's file card, a link in a message, the Files panel).
 * `where` gives the viewer path (relative in the chat's folder, else absolute), found when picked.
 */
export function fileMenuItems(opts: {
  chatId: number;
  name: string;
  /** Its name as messages say it, if not the real one (recording mode). */
  shownName?: string;
  where(): Promise<string>;
  /** Shown in Nightport's own viewer (left out in the Files panel, where a click does that). */
  onView?(path: string): void;
  /** What "Copy path" copies, if not the viewer path. */
  fullPath?: string;
  onCopied?(): void;
  onError(message: string): void;
  testId?: string;
}): MenuItem[] {
  const { chatId, name, where, onView, onError } = opts;
  const report = (e: unknown) => onError(e instanceof Error ? e.message : String(e));
  const t = (id: string) => (opts.testId ? `${opts.testId}-${id}` : undefined);
  const items: MenuItem[] = [];
  if (onView)
    items.push({
      id: 'view',
      label: 'Open in Nightport',
      icon: 'eye',
      testId: t('view'),
      run: () => void where().then(onView).catch(report),
    });
  if (!BINARY_FILE.test(name))
    items.push({
      id: 'copy',
      label: 'Copy contents',
      icon: 'copy',
      testId: t('copy'),
      run: () =>
        void where()
          .then((p) => unwrap(api.chatFiles.preview({ chatId, path: p })))
          .then(async (p) => {
            if (!isTextPreview(p)) throw new Error(`Can't copy text from ${opts.shownName ?? name}.`);
            await navigator.clipboard.writeText(p.text);
            opts.onCopied?.();
          })
          .catch(report),
    });
  items.push(
    {
      id: 'save',
      label: 'Save a copy...',
      icon: 'importIcon',
      testId: t('save'),
      run: () =>
        void where()
          .then((p) => unwrap(api.chatFiles.saveAs({ chatId, path: p })))
          .catch(report),
    },
    {
      id: 'path',
      label: 'Copy path',
      icon: 'copy',
      testId: t('path'),
      run: () =>
        void where()
          .then((p) => navigator.clipboard.writeText(opts.fullPath ?? p))
          .catch(report),
    },
  );
  if (opensInApp(name))
    items.push({
      id: 'open',
      label: 'Open in its app',
      icon: 'external',
      testId: t('open'),
      run: () =>
        void where()
          .then((p) => unwrap(api.chatFiles.open({ chatId, path: p })))
          .catch(report),
    });
  items.push({
    id: 'reveal',
    label: 'Show in folder',
    icon: 'folder',
    testId: t('reveal'),
    run: () =>
      void where()
        .then((p) => unwrap(api.chatFiles.reveal({ chatId, path: p })))
        .catch(report),
  });
  return items;
}

/**
 * An HTML page a chat made. Still by default (scripts and network off, as it was). "Run its scripts"
 * shows it from the PC's nppreview: scheme in a frame sandboxed without same-origin: its own scripts
 * run, it can't reach the app, and the network stays off (security.ts). Not on the phone, which
 * can't load that scheme.
 */
export function HtmlFrame({
  name,
  html,
  className,
  testId = 'html-preview',
  scripts,
  onScripts,
}: {
  name: string;
  html: string;
  className: string;
  testId?: string;
  scripts: boolean;
  onScripts(on: boolean): void;
}) {
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  useEffect(() => {
    setUrl(null);
    if (!scripts || isRemote) return;
    let alive = true;
    void unwrap(api.preview.page({ html }))
      .then((u) => alive && setUrl(u))
      .catch((e: unknown) => {
        if (!alive) return;
        setFailed(e instanceof Error ? e.message : String(e));
        onScripts(false);
      });
    return () => {
      alive = false;
    };
  }, [html, scripts]); // eslint-disable-line react-hooks/exhaustive-deps
  const live = scripts && url !== null;
  return (
    <>
      {live ? (
        <iframe
          key={url}
          className={className}
          title={`${name}, with its scripts running`}
          sandbox="allow-scripts"
          src={url}
          data-testid={`${testId}-live`}
        />
      ) : (
        <iframe
          key="still"
          className={className}
          title={`Preview of ${name}`}
          sandbox=""
          srcDoc={html}
          data-testid={testId}
        />
      )}
      <div className="html-frame-bar">
        {!isRemote && (
          <label className="check">
            <input
              type="checkbox"
              checked={scripts}
              onChange={(e) => {
                setFailed(null);
                onScripts(e.target.checked);
              }}
              data-testid={`${testId}-scripts`}
            />
            <span>Run its scripts</span>
          </label>
        )}
        <span className="small-label">
          {failed
            ? failed
            : scripts
              ? "Its scripts run here with the network off, so anything it loads from the web won't load."
              : 'Scripts and network are off in this preview.'}
        </span>
      </div>
    </>
  );
}

/** A PDF in Chromium's own viewer, from memory (a blob: URL made here and dropped when it goes). */
function PdfFrame({ data, name, className }: { data: string; name: string; className: string }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
    const made = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
    setUrl(made);
    return () => URL.revokeObjectURL(made);
  }, [data]);
  return url ? <iframe className={className} title={`PDF: ${name}`} src={url} data-testid="pdf-preview" /> : null;
}

export function fileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} bytes`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

const thumbs = new Map<string, Promise<string | null>>();

/** A small preview of an attached image, loaded once per file. */
export function useThumb(chatId: number, a: AttachmentInfo): string | null {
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
  const shown = useRedactor().path(attachment.name);
  return (
    <button
      type="button"
      className="attach-chip sent"
      title={`${shown}, ${fileSize(attachment.size)}. Show it in Files.`}
      onClick={() => onOpen(attachment.path)}
      data-testid={`attachment-${attachment.id}`}
    >
      {thumb ? (
        <img className="recording-cover" src={thumb} alt="" />
      ) : (
        <Icon name={IMAGE.test(attachment.name) ? 'image' : 'file'} size={14} />
      )}
      <span className="label">{shown}</span>
    </button>
  );
}

const absolute = (p: string) => /^([a-zA-Z]:[\\/]|\/)/.test(p);
/** Joins a chat folder's full path with a relative viewer path (or returns an already-absolute path). */
function resolveDisplayPath(folder: string, p: string): string {
  if (absolute(p)) return p;
  const sep = folder.includes('\\') ? '\\' : '/';
  return `${folder.replace(/[\\/]+$/, '')}${sep}${p.replace(/[\\/]/g, sep)}`;
}
/** The folder a file is in, kept short: its last two folders. */
const shortFolder = (p: string) => {
  const sep = p.includes('\\') ? '\\' : '/';
  const parts = p.split(/[\\/]/).slice(0, -1);
  return parts.length > 2 ? `...${sep}${parts.slice(-2).join(sep)}` : parts.join(sep);
};

function FileList({
  chatId,
  folder,
  entries,
  selected,
  empty,
  onSelect,
  onError,
  testId,
}: {
  chatId: number;
  folder: string;
  /** Entries whose path is absolute (made outside the chat's folder) show their folder too. */
  entries: ChatFileEntry[];
  selected: string | null;
  empty: string;
  onSelect(path: string): void;
  onError(message: string): void;
  testId: string;
}) {
  const rec = useRedactor();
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
        onError(`Can't copy text from ${rec.path(e.name)}.`);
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

  /** A file's own menu, as everywhere else (fileMenuItems), with Show in folder first here (11.6);
   * a click on the row shows it. */
  const menu = (e: ChatFileEntry): MenuItem[] => {
    const items = fileMenuItems({
      chatId,
      name: e.name,
      shownName: rec.path(e.name),
      where: async () => e.path,
      fullPath: resolveDisplayPath(folder, e.path),
      onError,
      testId: `file-menu-${e.name}`,
    }).map((i) =>
      i.id === 'copy'
        ? { ...i, run: () => void copyEntry(e) }
        : i.id === 'reveal'
          ? { ...i, testId: `file-reveal-${e.name}` }
          : i,
    );
    return [...items.filter((i) => i.id === 'reveal'), ...items.filter((i) => i.id !== 'reveal')];
  };
  return (
    <ul className="file-list" data-testid={testId}>
      {entries.map((e) => {
        const isCopied = copiedPath === e.path;
        const canCopy = !BINARY_FILE.test(e.name);
        const shown = rec.path(e.name);
        return (
          <li key={e.path} className={`row ${selected === e.path ? 'selected' : ''}${isCopied ? ' copied' : ''}`}>
            <button
              type="button"
              className="row-main"
              onClick={() => onSelect(e.path)}
              title={`${rec.path(e.path)}\n${fileSize(e.size)}, changed ${formatWhen(e.modifiedAt.replace('T', ' ').slice(0, 19)).toLowerCase()}`}
            >
              <Icon name={IMAGE.test(e.name) ? 'image' : 'file'} size={14} />
              <span className="label">
                {absolute(e.path) ? shown : rec.path(e.path.split('/').slice(1).join('/'))}
                {absolute(e.path) && <span className="file-where"> {shortFolder(rec.path(e.path))}</span>}
              </span>
              <span className="file-size">{fileSize(e.size)}</span>
            </button>
            <span className="row-action">
              {canCopy && (
                <button
                  type="button"
                  className={`ghost small icon-only file-copy-btn${isCopied ? ' is-copied' : ''}`}
                  aria-label={isCopied ? `Copied ${shown}` : `Copy ${shown}`}
                  title={isCopied ? 'Copied' : `Copy contents of ${shown}`}
                  onClick={() => void copyEntry(e)}
                  data-testid={`file-copy-${e.name}`}
                >
                  <Icon name={isCopied ? 'check' : 'copy'} size={13} />
                </button>
              )}
              <Menu label={`More for ${shown}`} items={menu(e)} testId={`file-menu-${e.name}`} />
            </span>
          </li>
        );
      })}
      {entries.length === 0 && empty && <li className="hint">{empty}</li>}
    </ul>
  );
}

/**
 * A file over the whole window: an image fitted (click for actual size), or a document, text or
 * page at reading width. Esc or the close button returns.
 */
export function FullView({
  name: given,
  size,
  preview,
  onError,
  onClose,
  actions,
  position,
  scripts: scriptsAtFirst = false,
}: {
  name: string;
  size: string;
  preview: FilePreview;
  onError(message: string): void;
  onClose(): void;
  /** More buttons for its header (the huddle room's Open and Show in folder). */
  actions?: ReactNode;
  /** An HTML page with its scripts already on (they were in the preview). */
  scripts?: boolean;
  position?: { current: { url: string; time: number } | null };
}) {
  const rec = useRedactor();
  // Masked here when whoever opens it gives the real name; a stand-in (from a huddle) is left as it comes.
  const from = useContext(LinkFromContext);
  const name = from && given === fileName(from) ? rec.path(given) : given;
  const [isFullScreen, setFullScreen] = useState(false);
  useEffect(() => {
    const sync = () => setFullScreen(document.fullscreenElement === rootRef.current);
    document.addEventListener('fullscreenchange', sync);
    return () => document.removeEventListener('fullscreenchange', sync);
  }, []);
  const [actualSize, setActual] = useState(false);
  // At its full size big letters could be read through the cover: while recording it always fits the window.
  const actual = actualSize && !rec.on;
  const [scripts, setScripts] = useState(scriptsAtFirst);
  const [copiedText, setCopiedText] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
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
  const closeNow = useRef(onClose);
  useLayoutEffect(() => {
    closeNow.current = onClose;
  });
  // Before it is painted, so an Escape right after it shows counts. Once per viewer: whoever opens it
  // often passes a new onClose with each render, and the focus must stay where I put it.
  useLayoutEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      // A link's menu open over it takes its own Escape, and so does a file opened from a link in it.
      if (document.fullscreenElement || e.key !== 'Escape' || (e.target as Element | null)?.closest?.('[role="menu"]'))
        return;
      if ([...document.querySelectorAll('.fullview')].at(-1) === rootRef.current) {
        e.stopPropagation();
        closeNow.current();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      before?.focus();
    };
  }, []);
  return createPortal(
    <div
      ref={rootRef}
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
        {actions}
        {document.fullscreenEnabled && (
          <button
            type="button"
            className="ghost small"
            aria-pressed={isFullScreen}
            onClick={() =>
              void (isFullScreen ? document.exitFullscreen() : rootRef.current?.requestFullscreen())?.catch(() =>
                onError('The system did not allow full screen.'),
              )
            }
          >
            {isFullScreen ? 'Exit full screen' : 'Fill display'}
          </button>
        )}
        {preview.kind === 'image' && rec.on && <CoveredNote />}
        {preview.kind === 'image' && !rec.on && (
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
        {preview.kind === 'media' && <MediaPlayer position={position} name={name} media={preview} covered={rec.on} />}
        {preview.kind === 'image' && (
          <img
            src={preview.dataUrl}
            alt={name}
            className="recording-cover"
            // Still pressed while covered, or a press on it would count as one beside it and close the viewer.
            style={rec.on ? { filter: COVER, pointerEvents: 'auto', cursor: 'default' } : undefined}
            draggable={!rec.on}
            onClick={() => !rec.on && setActual((a) => !a)}
            title={rec.on ? undefined : actual ? 'Click to fit' : 'Click for actual size'}
          />
        )}
        {preview.kind === 'markdown' && (
          <div className="fullview-doc">
            <DocumentPreview name={given} text={preview.text} markdown full />
          </div>
        )}
        {preview.kind === 'text' && (
          <div className="fullview-doc">
            <DocumentPreview name={given} text={preview.text} markdown={false} full />
          </div>
        )}
        {preview.kind === 'html' && (
          <div className="fullview-page">
            <HtmlFrame
              name={name}
              html={preview.text}
              className="fullview-frame"
              testId="fullview-html"
              scripts={scripts}
              onScripts={setScripts}
            />
          </div>
        )}
        {preview.kind === 'pdf' && <PdfFrame data={preview.data} name={name} className="fullview-frame" />}
        {preview.kind === 'none' && <p className="muted">{preview.reason}</p>}
      </div>
    </div>,
    document.body,
  );
}

function Preview({
  chatId,
  folder,
  path,
  preview,
  onOpenNote,
  onError,
  onClose,
}: {
  chatId: number;
  folder: string;
  path: string;
  preview: FilePreview;
  onOpenNote(path: string): void;
  onError(message: string): void;
  onClose(): void;
}) {
  const rec = useRedactor();
  const realName = fileName(path);
  /** Shown only: everything done with the file goes by its path. */
  const name = rec.path(realName);
  const fullPath = resolveDisplayPath(folder, path);
  const report = (e: unknown) => onError(e instanceof Error ? e.message : String(e));
  const [copied, setCopied] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [copiedText, setCopiedText] = useState(false);
  const [copiedPath, setCopiedPath] = useState(false);
  const position = useRef<{ url: string; time: number } | null>(null);
  const [full, setFull] = useState(false);
  const [scripts, setScripts] = useState(false);
  const copyTimer = useRef<number | null>(null);
  const pathTimer = useRef<number | null>(null);
  useEffect(() => {
    setCopied(null);
    setSaved(null);
    setCopiedText(false);
    setCopiedPath(false);
    position.current = null;
    setFull(false);
    setScripts(false);
  }, [path]);
  const saveCopy = () =>
    void unwrap(api.chatFiles.saveAs({ chatId, path }))
      .then((f) => f && setSaved(f))
      .catch(report);
  useEffect(
    () => () => {
      if (copyTimer.current !== null) window.clearTimeout(copyTimer.current);
      if (pathTimer.current !== null) window.clearTimeout(pathTimer.current);
    },
    [],
  );
  const canFull =
    preview.kind === 'media' ||
    preview.kind === 'image' ||
    preview.kind === 'markdown' ||
    preview.kind === 'text' ||
    preview.kind === 'html' ||
    preview.kind === 'pdf';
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
  const copyFullPath = () =>
    void navigator.clipboard
      .writeText(fullPath)
      .then(() => {
        setCopiedPath(true);
        if (pathTimer.current !== null) window.clearTimeout(pathTimer.current);
        pathTimer.current = window.setTimeout(() => setCopiedPath(false), 1500);
      })
      .catch(report);
  const toLibrary = () => void unwrap(api.chatFiles.moveToLibrary({ chatId, path })).then(setCopied).catch(report);
  return (
    <section className="preview" aria-label={`Preview of ${name}`} data-testid="file-preview">
      <div className="preview-head">
        <span className="label mono">{name}</span>
        <span className="small-label">{fileSize(preview.size)}</span>
        <span className="spacer" />
        <button
          type="button"
          className="ghost small icon-only"
          aria-label={`Close the preview of ${name}`}
          title="Close the preview"
          onClick={onClose}
          data-testid="file-preview-close"
        >
          <Icon name="x" size={14} />
        </button>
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
        <button
          type="button"
          className={`ghost small${copiedPath ? ' is-copied' : ''}`}
          onClick={copyFullPath}
          title={`Copy full path: ${rec.path(fullPath)}`}
          data-testid="file-copy-path"
        >
          <Icon name={copiedPath ? 'check' : 'copy'} size={13} />
          {copiedPath ? 'Path copied' : 'Copy path'}
        </button>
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
        <button
          type="button"
          className="ghost small"
          onClick={saveCopy}
          title="Save a copy where you pick (a download)"
          data-testid="file-save"
        >
          <Icon name="importIcon" size={13} />
          Save a copy
        </button>
        {!isRemote && !rec.on && canFull && preview.kind !== 'pdf' && (
          <button
            type="button"
            className="ghost small"
            title="Open a one-time local snapshot. Scripts stay off. Text opens as source."
            onClick={() => void unwrap(api.chatFiles.open({ chatId, path, browser: true })).catch(report)}
          >
            {' '}
            <Icon name="external" size={13} /> {preview.kind === 'html' ? 'Browser snapshot' : 'Open in browser'}
          </button>
        )}
        {opensInApp(realName) && (
          <button
            type="button"
            className="ghost small"
            onClick={() => void unwrap(api.chatFiles.open({ chatId, path })).catch(report)}
            data-testid="file-open"
          >
            <Icon name="external" size={13} />
            Open in its app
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
      {preview.kind === 'html' && !isRemote && !rec.on && (
        <p className="small-label" data-testid="html-snapshot-help">
          The browser snapshot opens once. For linked images, videos or styles, choose Show in folder and open the
          original HTML file if you trust it.
        </p>
      )}
      {absolute(path) && (
        <p className="small-label file-full-path" title={rec.path(path)}>
          {rec.path(path)}
        </p>
      )}
      {saved && (
        <p className="small-label" data-testid="file-saved">
          Saved a copy to {rec.path(saved)}.
        </p>
      )}
      {copied && (
        <p className="small-label" data-testid="library-copied">
          Copied to{' '}
          <button type="button" className="link" onClick={() => onOpenNote(copied)}>
            {rec.path(copied)}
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
            <DocumentPreview key={path} name={realName} text={preview.text} markdown />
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
          <DocumentPreview key={path} name={realName} text={preview.text} markdown={false} />
        </div>
      )}
      {preview.kind === 'image' && (
        <button
          type="button"
          className="preview-image-button"
          // The cover fades out past the picture's edge: kept off the buttons above it.
          style={rec.on ? { overflow: 'hidden' } : undefined}
          onClick={() => setFull(true)}
          title="Click to see it full screen"
          data-testid="preview-image"
        >
          <img
            className="preview-image recording-cover"
            style={rec.on ? { filter: COVER } : undefined}
            src={preview.dataUrl}
            alt={name}
          />
        </button>
      )}
      {preview.kind === 'image' && rec.on && <CoveredNote />}
      {preview.kind === 'html' && (
        <HtmlFrame name={name} html={preview.text} className="preview-frame" scripts={scripts} onScripts={setScripts} />
      )}
      {preview.kind === 'pdf' && <PdfFrame data={preview.data} name={name} className="preview-frame preview-pdf" />}
      {preview.kind === 'none' && <p className="muted">{preview.reason}</p>}
      {preview.kind === 'media' && !full && (
        <MediaPlayer position={position} key={path} name={name} media={preview} covered={rec.on} />
      )}
      {full && (
        <FullView
          position={position}
          name={name}
          size={fileSize(preview.size)}
          preview={preview}
          onError={onError}
          onClose={() => setFull(false)}
          scripts={scripts}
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
  /** A file to open; `n` counts the asks, so the same file can be asked for again. */
  focus: { path: string; n: number } | null;
  /** A vault note outside the chat folder (research, a library copy). */
  onOpenNote(path: string): void;
  onError(message: string): void;
}

/** The size and time of a file as the list has it; null when it isn't listed. */
function stampIn(l: ChatFiles, file: string): string | null {
  const inFolder = l.inFolder ? [...l.inFolder.shared, ...l.inFolder.chats.flatMap((c) => c.entries)] : [];
  const e = [...l.artifacts, ...l.files, ...l.made, ...inFolder].find((x) => x.path === file);
  return e ? `${e.size} ${e.modifiedAt}` : null;
}

/** This chat's folder: what the models made and what I attached, with a preview. */
export function FilesPane({ chatId, refreshKey, focus, onOpenNote, onError }: Props) {
  const [listing, setListing] = useState<ChatFiles | null>(null);
  const [linked, setLinked] = useState<LinkedNote[]>([]);
  const [selected, setSelected] = useState<string | null>(focus?.path ?? null);
  const [preview, setPreview] = useState<FilePreview | null>(null);
  /** The list, or the picked file, that couldn't be read: said where it would be, with a way to try again. */
  const [failed, setFailed] = useState<'list' | 'file' | null>(null);
  const [again, setAgain] = useState(0);
  /** The reads of the list, by number: one that comes in after a newer one, or for the chat before this, isn't shown. */
  const reads = useRef({ chatId, asked: 0, shown: 0 });
  const paneRef = useRef<HTMLElement>(null);
  /** The chat and file whose preview is on screen. */
  const shownFile = useRef<string | null>(null);
  const rec = useRedactor();
  const report = useCallback((e: unknown) => onError(e instanceof Error ? e.message : String(e)), [onError]);

  useEffect(() => {
    if (!focus) return;
    setSelected(focus.path);
    paneRef.current?.scrollTo({ top: 0 });
  }, [focus]);

  useEffect(() => {
    const read = ++reads.current.asked;
    reads.current.chatId = chatId;
    const late = () => reads.current.chatId !== chatId || read < reads.current.shown;
    unwrap(api.chatFiles.list({ chatId }))
      .then((l) => {
        if (late()) return;
        reads.current.shown = read;
        setListing(l);
        setFailed((f) => (f === 'list' ? null : f));
      })
      .catch((e: unknown) => {
        if (late()) return;
        setFailed('list');
        report(e);
      });
    unwrap(api.chatFiles.linked({ chatId }))
      .catch(() => [])
      .then((l) => {
        if (!late()) setLinked(l);
      });
  }, [chatId, refreshKey, focus, report, again]);

  // What the list says about the picked file: read again only when that changes, not with every step of the chat.
  // Null until there is a list: nothing is shown before.
  const pickedNow = listing && selected ? `${listing.folder} ${stampIn(listing, selected) ?? refreshKey}` : null;

  useEffect(() => {
    if (!selected) {
      shownFile.current = null;
      setPreview(null);
      return;
    }
    let live = true;
    // The same file read again as the chat works: swapped in when it comes, and I keep my place in it.
    const which = `${chatId}:${selected}`;
    if (shownFile.current !== which) {
      shownFile.current = which;
      // Never the last file's preview under this one's name while it loads (or if it fails).
      setPreview(null);
      setFailed((f) => (f === 'file' ? null : f));
      // The preview is at the top of the panel: bring it into view, however long the list is.
      paneRef.current?.scrollTo({ top: 0 });
    }
    if (pickedNow === null) return;
    unwrap(api.chatFiles.preview({ chatId, path: selected }))
      .then((p) => {
        if (!live) return;
        setPreview(p);
        setFailed((f) => (f === 'file' ? null : f));
      })
      .catch((e: unknown) => {
        if (!live) return;
        setFailed('file');
        report(e);
      });
    return () => {
      live = false;
    };
  }, [chatId, selected, pickedNow, report, again]);

  if (!listing)
    return (
      <aside className="changes files-pane" data-testid="files-pane">
        {failed === 'list' && <LoadFailed what="this chat's files" onRetry={() => setAgain((n) => n + 1)} />}
      </aside>
    );
  // Shown only: the folder's stand-in while recording mode is on.
  const shownFolder = rec.path(listing.folder);
  const folderName = shownFolder.split(/[\\/]/).pop();

  return (
    <aside ref={paneRef} className="changes files-pane" data-testid="files-pane">
      <div className="changes-head">
        <div>
          <div className="branch-name">
            <Icon name="folder" size={14} />
            <span className="label">This chat's folder</span>
          </div>
          <div className="small-label label" title={shownFolder}>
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

      {/* At the top, under the folder: a chat can have made hundreds of files, and a preview below
          them all was out of sight. */}
      {selected && !preview && failed === 'file' && (
        <LoadFailed what={rec.path(fileName(selected))} onRetry={() => setAgain((n) => n + 1)} />
      )}
      {selected && preview && (
        <LinkFromContext.Provider value={selected}>
          <Preview
            chatId={chatId}
            folder={listing.folder}
            path={selected}
            preview={preview}
            onOpenNote={onOpenNote}
            onError={onError}
            onClose={() => setSelected(null)}
          />
        </LinkFromContext.Provider>
      )}

      <div className="section-title">
        <span>
          Made in this chat <span className="count">{listing.artifacts.length + listing.made.length}</span>
        </span>
      </div>
      {(listing.artifacts.length > 0 || listing.made.length === 0) && (
        <FileList
          entries={listing.artifacts}
          selected={selected}
          onSelect={setSelected}
          empty={
            listing.made.length ? '' : 'Nothing yet. Documents, mockups and diagrams the model makes for you land here.'
          }
          testId="artifact-list"
          chatId={chatId}
          folder={listing.folder}
          onError={onError}
        />
      )}
      {listing.made.length > 0 && (
        <FileList
          entries={listing.made}
          selected={selected}
          onSelect={setSelected}
          empty=""
          testId="made-list"
          chatId={chatId}
          folder={listing.folder}
          onError={onError}
        />
      )}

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
        folder={listing.folder}
        onError={onError}
      />

      {listing.inFolder && (
        <div data-testid="folder-files">
          <div className="section-title">
            <span title={rec.path(listing.inFolder.sharedDir)}>
              Shared in {rec.name(listing.inFolder.name)}{' '}
              <span className="count">{listing.inFolder.shared.length}</span>
            </span>
          </div>
          <FileList
            entries={listing.inFolder.shared}
            selected={selected}
            onSelect={setSelected}
            empty="Nothing yet. A chat puts a file here when every chat in this folder should use it."
            testId="shared-list"
            chatId={chatId}
            folder={listing.folder}
            onError={onError}
          />
          {listing.inFolder.chats.map((c) => (
            <div key={c.chatId} data-testid={`sibling-files-${c.chatId}`}>
              <div className="section-title">
                <span>
                  From {rec.name(c.title)} <span className="count">{c.entries.length}</span>
                </span>
              </div>
              <FileList
                entries={c.entries}
                selected={selected}
                onSelect={setSelected}
                empty=""
                testId={`sibling-list-${c.chatId}`}
                chatId={chatId}
                folder={listing.folder}
                onError={onError}
              />
            </div>
          ))}
        </div>
      )}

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
                  title={`${rec.path(n.path)}\n${KIND_LABELS[n.kind]}, changed ${formatWhen(isoForFormat(n.modifiedAt)).toLowerCase()}`}
                  data-testid={`linked-${n.kind}`}
                >
                  <Icon name={n.kind === 'research' ? 'search' : 'notes'} size={14} />
                  <span className="label">{rec.name(n.title)}</span>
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
    </aside>
  );
}

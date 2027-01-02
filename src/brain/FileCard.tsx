// The Brain's file card: what a changed or saved file is, who changed it last and when, its last
// change as a diff (or the file itself), a picture, a model or a sound for an asset, and what to do
// with it: attach it to a chat, open the chat that changed it, open it, or show it in its folder.
// It opens over the brain; Esc or a click on empty space closes it.
import { useEffect, useState } from 'react';
import type { GraphNode, GraphNodeDetail } from '../../electron/shared/types';
import { api, unwrap } from '../api';
import { Icon, MODEL_NAMES, isModelId } from '../components/Icon';
import { dataUrlBuffer, glbThumb } from '../components/glbThumb';
import { previewsInCard } from '../../electron/shared/file-kinds';
import { agoWords } from './ago';

export const FILE_KIND_WORD: Record<NonNullable<GraphNode['fileKind']>, string> = {
  code: 'Code file',
  doc: 'Doc',
  asset_3d: '3D model',
  asset_image: 'Picture',
  asset_audio: 'Sound',
  other: 'File',
};

/** A file's one line: "Skylark · Edited 12m ago by Claude", or "Saved 2d ago" for an asset no chat changed. */
export function fileLine(n: GraphNode, byId: ReadonlyMap<string, GraphNode>, now = Date.now()): string {
  const project = n.project !== undefined ? byId.get(`p:${n.project}`)?.label : undefined;
  const chat = n.lastChatId ? byId.get(`c:${n.lastChatId}`) : undefined;
  const who = chat?.provider ? (isModelId(chat.provider) ? MODEL_NAMES[chat.provider] : chat.provider) : null;
  const when = `${n.lastChatId ? 'Edited' : 'Saved'} ${agoWords(n.time, now)}${n.lastChatId && who ? ` by ${who}` : ''}`;
  return project ? `${project} · ${when}` : when;
}

/** One line of a diff, coloured by what it is. */
function DiffLine({ line }: { line: string }) {
  const cls =
    line.startsWith('+') && !line.startsWith('+++')
      ? 'add'
      : line.startsWith('-') && !line.startsWith('---')
        ? 'del'
        : line.startsWith('@@') || line.startsWith('***') || line.startsWith('diff ')
          ? 'hunk'
          : '';
  return <span className={`core-diff-line ${cls}`}>{line || ' '}</span>;
}

/** A model's picture, or a sound, from the project's assets folder (small files only). */
function useAssetMedia(node: GraphNode, want: boolean): string | null | undefined {
  const [url, setUrl] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    if (!want || node.project === undefined || !node.path) {
      setUrl(null);
      return;
    }
    let live = true;
    setUrl(undefined);
    const load = () =>
      unwrap(api.artworkVault.projectMedia({ projectId: node.project!, relPath: node.path! })).catch(() => null);
    const done = (u: string | null) => live && setUrl(u);
    if (node.fileKind === 'asset_3d')
      void glbThumb(`brain:${node.id}:${node.time}`, async () => dataUrlBuffer(await load())).then(done, () =>
        done(null),
      );
    else void load().then(done);
    return () => {
      live = false;
    };
  }, [node.id, node.project, node.path, node.fileKind, node.time, want]);
  return url;
}

export function FileCard({
  node,
  detail,
  byId,
  onAttach,
  onOpenChat,
  onError,
  remote = false,
}: {
  /** On the phone: nothing that opens or copies a file on the PC. */
  remote?: boolean;
  node: GraphNode;
  detail: GraphNodeDetail | null;
  byId: ReadonlyMap<string, GraphNode>;
  onAttach(): void;
  onOpenChat(chatId: number): void;
  onError(message: string): void;
}) {
  const kind = node.fileKind ?? 'other';
  const file = detail?.file;
  const missing = detail?.exists === false;
  const textual = kind === 'code' || kind === 'doc' || kind === 'other';
  const [view, setView] = useState<'diff' | 'file'>('diff');
  useEffect(() => setView('diff'), [node.id]);
  const isAsset = kind === 'asset_3d' || kind === 'asset_image' || kind === 'asset_audio';
  // Only a .glb or a sound in the project's assets folder can be drawn or played here.
  const playable = !remote && !!node.path && previewsInCard(node.path);
  const media = useAssetMedia(node, !missing && playable && (kind === 'asset_3d' || kind === 'asset_audio'));
  const lastChat = file?.lastChatId ?? node.lastChatId ?? null;
  const fail = (e: unknown) => onError(e instanceof Error ? e.message : String(e));
  const preview = detail?.preview;
  /** Why a model or sound isn't drawn or played on the card. */
  const whyNot = (what: 'model' | 'sound') =>
    remote
      ? `Open it on your computer to ${what === 'model' ? 'see' : 'hear'} it.`
      : what === 'model'
        ? "Only .glb models in the project's assets folder are drawn here. Open it to see it."
        : "Only sounds in the project's assets folder play here. Open it to hear it.";
  const diff = file?.diff ?? null;
  const showDiff = textual && view === 'diff' && diff !== null;

  return (
    <div className="core-file-card" data-testid="core-file-card">
      <p className="core-file-meta" data-testid="core-file-meta">
        <span>{fileLine(node, byId)}</span>
        {file?.lastChatLabel && <span className="core-file-agent">In {file.lastChatLabel}</span>}
        {file && file.edits > 1 && <span>{file.edits} changes</span>}
      </p>

      <div className="core-file-actions">
        {!remote && (
          <button
            type="button"
            className="core-btn primary"
            disabled={missing || !lastChat}
            title={lastChat ? 'Put this file in the message box of the chat that changed it' : 'No chat changed it yet'}
            onClick={onAttach}
            data-testid="core-file-attach"
          >
            <Icon name="plus" size={13} />
            Attach to chat
          </button>
        )}
        {lastChat && (
          <button
            type="button"
            className="core-btn"
            onClick={() => onOpenChat(lastChat)}
            data-testid="core-file-open-chat"
          >
            <Icon name="external" size={13} />
            Open last chat
          </button>
        )}
        {!remote && (
          <>
            <button
              type="button"
              className="core-btn"
              disabled={missing}
              title="Open it in its own app (scripts and programs are shown in their folder instead)"
              onClick={() => void unwrap(api.graph.open({ id: node.id })).catch(fail)}
              data-testid="core-file-open"
            >
              <Icon name="file" size={13} />
              Open
            </button>
            <button
              type="button"
              className="core-btn"
              disabled={missing}
              onClick={() => void unwrap(api.graph.reveal({ id: node.id })).catch(fail)}
              data-testid="core-file-reveal"
            >
              <Icon name="folder" size={13} />
              Reveal in folder
            </button>
          </>
        )}
      </div>

      {missing ? (
        <div className="core-file-missing" data-testid="core-file-missing">
          <strong>File moved or deleted</strong>
          <span>
            It isn&apos;t at {node.path} anymore.{lastChat ? ' The chat that changed it last is still here.' : ''}
          </span>
        </div>
      ) : textual ? (
        <div className="core-file-body">
          {diff !== null && (
            <div className="core-file-tabs" role="group" aria-label="Show">
              <button
                type="button"
                aria-pressed={view === 'diff'}
                className={view === 'diff' ? 'on' : ''}
                onClick={() => setView('diff')}
                data-testid="core-file-view-diff"
              >
                Last change
              </button>
              <button
                type="button"
                aria-pressed={view === 'file'}
                className={view === 'file' ? 'on' : ''}
                onClick={() => setView('file')}
                data-testid="core-file-view-file"
              >
                File
              </button>
            </div>
          )}
          {showDiff ? (
            <pre className="core-file-code core-diff" data-testid="core-file-diff">
              {diff.split('\n').map((l, i) => (
                <DiffLine key={i} line={l} />
              ))}
            </pre>
          ) : preview && (preview.kind === 'text' || preview.kind === 'markdown' || preview.kind === 'html') ? (
            <pre className="core-file-code">{preview.text}</pre>
          ) : (
            <p className="core-more">{preview?.kind === 'none' ? preview.reason : 'No preview for this file.'}</p>
          )}
        </div>
      ) : isAsset ? (
        <div className="core-file-body core-file-asset">
          {kind === 'asset_image' &&
            (preview?.kind === 'image' ? (
              <img src={preview.dataUrl} alt={node.label} className="core-file-image" data-testid="core-file-image" />
            ) : (
              <p className="core-more">{preview?.kind === 'none' ? preview.reason : 'No preview for this picture.'}</p>
            ))}
          {kind === 'asset_3d' &&
            (!playable ? (
              <p className="core-more" data-testid="core-file-no-preview">
                {whyNot('model')}
              </p>
            ) : media === undefined ? (
              <p className="core-more">Drawing the model</p>
            ) : media ? (
              <img
                src={media}
                alt={`The model ${node.label}`}
                className="core-file-image studio"
                data-testid="core-file-model"
              />
            ) : (
              <p className="core-more">
                This model couldn&apos;t be drawn here (the limit is 24 MB). Open it to see it.
              </p>
            ))}
          {kind === 'asset_audio' &&
            (!playable ? (
              <p className="core-more" data-testid="core-file-no-preview">
                {whyNot('sound')}
              </p>
            ) : media === undefined ? (
              <p className="core-more">Loading the sound</p>
            ) : media ? (
              <audio src={media} controls className="core-file-audio" data-testid="core-file-audio" />
            ) : (
              <p className="core-more">
                This sound couldn&apos;t be loaded here (the limit is 4 MB). Open it to hear it.
              </p>
            ))}
        </div>
      ) : null}
    </div>
  );
}

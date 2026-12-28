// The details beside the assets: one file, what it is, which of the project's files name it, and what
// can be done with it.
import { useEffect, useState } from 'react';
import type { AssetUses, Project, ProjectAssetEntry } from '../../electron/shared/types';
import { api, unwrap } from '../api';
import { useRedactor } from '../recording';
import { KIND, fmtBytes, isGlb, kindWords, loadModel, useMedia } from './assetMedia';
import { glbThumb } from './glbThumb';
import { Icon } from './Icon';
import { Select } from './Select';

/** "Named in main.js and 2 other files", from what git found. */
export function usesWords(uses: AssetUses): string {
  if (!uses.known) return "This project doesn't use git, so Nightport can't tell where it is used.";
  const n = uses.files.length + uses.more;
  if (n === 0) return 'No other file in the project names it yet.';
  return n === 1 ? 'Named in one file:' : `Named in ${n} files:`;
}

export function AssetDetails({
  a,
  projects,
  onLarge,
  onAgain,
  onCopied,
  onError,
}: {
  a: ProjectAssetEntry;
  projects: Project[];
  onLarge(): void;
  /** Make another like it: in Make when Nightport knows its words, else in a chat. */
  onAgain(): void;
  /** It is in another project now. */
  onCopied(): void;
  onError(message: string): void;
}) {
  const rec = useRedactor();
  const glb = isGlb(a);
  const url = useMedia(a, a.kind === 'audio' || a.kind === 'image');
  const [shot, setShot] = useState<string | null>(null);
  const [dims, setDims] = useState<string | null>(null);
  const [broken, setBroken] = useState(false);
  const [uses, setUses] = useState<AssetUses | null | 'failed'>(null);
  const [choosing, setChoosing] = useState(false);
  const [target, setTarget] = useState('');
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<string | null>(null);

  useEffect(() => {
    if (!glb) return;
    let live = true;
    void glbThumb(a.id, () => loadModel(a)).then((png) => live && setShot(png));
    return () => {
      live = false;
    };
  }, [a, glb]);

  const { projectId, relPath } = a;
  useEffect(() => {
    let live = true;
    if (projectId === 0) return;
    void unwrap(api.artworkVault.assetUses({ projectId, relPath }))
      .then((u) => live && setUses(u))
      .catch(() => live && setUses('failed'));
    return () => {
      live = false;
    };
  }, [projectId, relPath]);

  const others = projects.filter((p) => p.id !== a.projectId);
  const fail = (e: unknown) => onError(e instanceof Error ? e.message : String(e));

  const copy = async () => {
    const to = others.find((p) => String(p.id) === target);
    if (!to) return;
    setBusy(true);
    try {
      const done = await unwrap(api.artworkVault.copyToProject({ projectId, relPath, toProjectId: to.id }));
      setSaid(`Copied to ${rec.name(to.name)}, as ${rec.path(done.relPath)}. Its licence line went along.`);
      setChoosing(false);
      onCopied();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };

  // A sound plays right here; only a picture and a model gain from more room.
  const canLarge = a.kind === 'image' || glb;
  return (
    <aside className="asset-details" aria-label={`About ${rec.name(a.name)}`} data-testid="asset-details">
      <div className={`asset-details-visual ${a.kind === 'image' ? 'checker' : ''}`}>
        {shot ? (
          <img src={shot} alt="" draggable={false} />
        ) : a.kind === 'image' && url && !broken ? (
          <img
            src={url}
            alt=""
            className="recording-cover"
            draggable={false}
            onError={() => setBroken(true)}
            onLoad={(e) => {
              const { naturalWidth: w, naturalHeight: h } = e.currentTarget;
              if (a.ext !== '.svg' && w && h) setDims(`${w} x ${h}`);
              // A tiny picture (an icon, a sprite) is shown bigger, with its pixels left sharp.
              const tiny = a.ext !== '.svg' && w > 0 && h > 0 && Math.max(w, h) <= 64;
              e.currentTarget.classList.toggle('tiny', tiny);
            }}
          />
        ) : a.kind === 'audio' && url ? (
          <audio src={url} controls aria-label={`Play ${rec.name(a.name)}`} />
        ) : (
          <Icon name={KIND[a.kind].icon} size={36} />
        )}
      </div>
      <h2 title={rec.path(a.relPath)}>{rec.name(a.name)}</h2>
      <dl>
        <dt>Kind</dt>
        <dd>{kindWords(a)}</dd>
        <dt>Project</dt>
        <dd>{rec.name(a.projectName)}</dd>
        <dt>Size</dt>
        <dd>
          {dims ? `${dims}, ` : ''}
          {fmtBytes(a.bytes)}
        </dd>
        <dt>Changed</dt>
        <dd>{new Date(a.mtimeMs).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' })}</dd>
      </dl>
      <div className="asset-details-uses" data-testid="asset-uses">
        {projectId === 0 ? (
          <p>Shared with every local project. Copy it into a project before editing.</p>
        ) : uses === null ? (
          <p className="muted">Looking for where it is used...</p>
        ) : uses === 'failed' ? (
          <p className="muted">Nightport couldn&apos;t look for where it is used.</p>
        ) : (
          <>
            <p className={uses.files.length ? undefined : 'muted'}>{usesWords(uses)}</p>
            {uses.files.length > 0 && (
              <ul>
                {uses.files.map((f) => (
                  <li key={f} title={rec.path(f)}>
                    {rec.path(f)}
                  </li>
                ))}
                {uses.more > 0 && <li className="muted">and {uses.more} more</li>}
              </ul>
            )}
          </>
        )}
      </div>
      <div className="asset-details-actions">
        {canLarge && (
          <button type="button" className="secondary" onClick={onLarge} data-testid="asset-large">
            <Icon name={KIND[a.kind].icon} size={14} />
            {glb ? 'Turn it in 3D' : 'See it large'}
          </button>
        )}
        {projectId !== 0 && (
          <button
            type="button"
            className="secondary"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                await unwrap(api.artworkVault.copyToProject({ projectId, relPath, toProjectId: 0 }));
                setSaid('Saved in Shared. The original stays here.');
                onCopied();
              } catch (e) {
                fail(e);
              } finally {
                setBusy(false);
              }
            }}
          >
            Save to Shared
          </button>
        )}
        {projectId !== 0 && a.kind !== 'video' && (
          <button type="button" className="secondary" onClick={onAgain} data-testid="asset-again">
            <Icon name="sparkle" size={14} />
            Make another like it
          </button>
        )}
        {others.length > 0 &&
          (choosing ? (
            <div className="asset-details-copy">
              <Select
                value={target}
                onChange={(e) => setTarget(e.target.value)}
                aria-label="Copy to which project"
                data-testid="asset-copy-target"
              >
                <option value="">Choose a project</option>
                {others.map((p) => (
                  <option key={p.id} value={String(p.id)}>
                    {rec.name(p.name)}
                  </option>
                ))}
              </Select>
              <div className="asset-details-copy-actions">
                <button type="button" className="ghost" onClick={() => setChoosing(false)}>
                  Cancel
                </button>
                <button
                  type="button"
                  className="primary"
                  disabled={!target || busy}
                  onClick={() => void copy()}
                  data-testid="asset-copy-go"
                >
                  Copy it there
                </button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              className="secondary"
              onClick={() => {
                setSaid(null);
                setChoosing(true);
              }}
              data-testid="asset-copy"
            >
              <Icon name="copy" size={14} />
              {projectId === 0 ? 'Copy to project' : 'Copy to another project'}
            </button>
          ))}
        <button
          type="button"
          className="ghost"
          onClick={() => void unwrap(api.artworkVault.showInFolder({ projectId, relPath })).catch(fail)}
          data-testid="asset-folder"
        >
          <Icon name="folder" size={14} />
          Show in folder
        </button>
      </div>
      {said && (
        <p className="asset-details-said" role="status" data-testid="asset-said">
          {said}
        </p>
      )}
    </aside>
  );
}

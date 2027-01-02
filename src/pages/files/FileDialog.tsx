// One file, large: the picture, the sound to play or the model to turn, what it is, where it is used, and a button
// that copies it to another project.
import { useCallback, useEffect, useState } from 'react';
import type { AssetUses, Project, ProjectAssetEntry } from '../../../electron/shared/types';
import { api, unwrap } from '../../api';
import { GlbPreviewCanvas } from '../../components/ArtworkVaultPane';
import { KIND, fmtBytes, isGlb, kindWords, loadModel, useMedia } from '../../components/assetMedia';
import { useRedactor } from '../../recording';
import { Button, Dialog, Notice, Select } from '../../ui';
import { count, say } from '../project/words';
import '../project/dialogs.css';

/** What git found about where a file is used. */
export function usesWords(uses: AssetUses): string {
  if (!uses.known) return "This project has no Git, so Nightport can't tell where it is used.";
  const n = uses.files.length + uses.more;
  return n === 0 ? 'No other file in the project names it yet.' : `Named in ${count(n, 'file')}:`;
}

export function FileDialog({
  a,
  projects,
  onAgain,
  onCopied,
  onClose,
}: {
  a: ProjectAssetEntry;
  projects: readonly Project[];
  /** Make another like it: here when Nightport knows its words, else in a chat. */
  onAgain(): void;
  /** It is in another project now too. */
  onCopied(): void;
  onClose(): void;
}) {
  const r = useRedactor();
  const glb = isGlb(a);
  const url = useMedia(a, a.kind === 'image' || a.kind === 'audio');
  const load = useCallback(() => loadModel(a), [a]);
  const [dims, setDims] = useState<string | null>(null);
  const [broken, setBroken] = useState(false);
  const [uses, setUses] = useState<AssetUses | null | 'failed'>(null);
  const [choosing, setChoosing] = useState(false);
  const [target, setTarget] = useState('');
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<{ words: string; failed: boolean } | null>(null);

  const { projectId, relPath } = a;
  const shared = projectId === 0;
  useEffect(() => {
    if (projectId === 0) return;
    let live = true;
    void unwrap(api.artworkVault.assetUses({ projectId, relPath }))
      .then((u) => live && setUses(u))
      .catch(() => live && setUses('failed'));
    return () => {
      live = false;
    };
  }, [projectId, relPath]);

  const others = projects.filter((p) => p.id !== projectId && !p.general);
  const act = async (work: () => Promise<string | null>) => {
    setBusy(true);
    setSaid(null);
    try {
      const words = await work();
      if (words) setSaid({ words, failed: false });
    } catch (e) {
      setSaid({ words: say(e), failed: true });
    } finally {
      setBusy(false);
    }
  };
  const copy = (to: Project) =>
    act(async () => {
      const done = await unwrap(api.artworkVault.copyToProject({ projectId, relPath, toProjectId: to.id }));
      setChoosing(false);
      onCopied();
      return `Copied to ${r.name(to.name)}, as ${r.path(done.relPath)}. Its licence line went along.`;
    });

  return (
    <Dialog
      wide
      title={r.name(a.name)}
      subtitle={`${kindWords(a)}, ${dims ? `${dims}, ` : ''}${fmtBytes(a.bytes)}. In ${r.name(a.projectName)}`}
      onClose={onClose}
      testId="asset-details"
      footer={
        <>
          <Button onClick={onClose}>Close</Button>
          {others.length > 0 && !choosing && (
            <Button kind="main" icon="copy" onClick={() => setChoosing(true)} testId="asset-copy">
              {shared ? 'Copy to a project' : 'Copy to another project'}
            </Button>
          )}
        </>
      }
    >
      <div className="pd-makers">
        <div className={`fm-large${a.kind === 'image' ? ' is-picture' : ''}`} data-testid="asset-preview">
          {glb ? (
            <div className="fm-model">
              <GlbPreviewCanvas assetId={a.id} load={load} />
            </div>
          ) : a.kind === 'video' || a.kind === '3d' ? (
            <p>
              {a.kind === 'video' ? 'A video' : 'This kind of 3D model'} can&apos;t be shown here. Show it in its folder
              to open it.
            </p>
          ) : url === undefined ? (
            <p>Loading the file...</p>
          ) : url === null ? (
            <p>This file is too big to show here (over 4 MB), or it can&apos;t be read.</p>
          ) : broken ? (
            <p>This picture can&apos;t be shown. The file may be damaged.</p>
          ) : a.kind === 'image' ? (
            <img
              src={url}
              alt={r.name(a.name)}
              className="recording-cover"
              onError={() => setBroken(true)}
              onLoad={(e) => {
                const { naturalWidth: w, naturalHeight: h } = e.currentTarget;
                if (a.ext === '.svg' || !w || !h) return;
                setDims(`${w} x ${h}`);
                // A tiny picture (an icon, a sprite) is shown bigger, with its pixels left sharp.
                e.currentTarget.classList.toggle('is-tiny', Math.max(w, h) <= 128);
              }}
            />
          ) : (
            <audio src={url} controls aria-label={`Play ${r.name(a.name)}`} />
          )}
        </div>
        {choosing && (
          <div className="pd-line">
            <Select
              value={target}
              onChange={(e) => setTarget(e.target.value)}
              aria-label="Copy to which project"
              data-testid="asset-copy-target"
            >
              <option value="">Choose a project</option>
              {others.map((p) => (
                <option key={p.id} value={String(p.id)}>
                  {r.name(p.name)}
                </option>
              ))}
            </Select>
            <Button
              kind="main"
              disabled={!target || busy}
              onClick={() => void copy(others.find((p) => String(p.id) === target)!)}
              testId="asset-copy-go"
            >
              Copy it there
            </Button>
            <Button kind="quiet" onClick={() => setChoosing(false)}>
              Not now
            </Button>
          </div>
        )}
        {said && <Notice message={r.text(said.words)} tone={said.failed ? 'danger' : 'ok'} testId="asset-said" />}
        <div className="pd-line">
          <Button
            size="sm"
            icon="folder"
            onClick={() =>
              void act(async () => {
                await unwrap(api.artworkVault.showInFolder({ projectId, relPath }));
                return null;
              })
            }
            testId="asset-folder"
          >
            Show in its folder
          </Button>
          <Button
            size="sm"
            icon="copy"
            onClick={() =>
              void act(async () => {
                await navigator.clipboard.writeText(a.absPath);
                return 'Its path is on the clipboard.';
              })
            }
            testId="asset-path"
          >
            Copy its path
          </Button>
          {!shared && a.kind !== 'video' && (
            <Button size="sm" icon="sparkle" onClick={onAgain} testId="asset-again">
              Make another like it
            </Button>
          )}
          {!shared && (
            <Button
              size="sm"
              disabled={busy}
              onClick={() =>
                void act(async () => {
                  await unwrap(api.artworkVault.copyToProject({ projectId, relPath, toProjectId: 0 }));
                  onCopied();
                  return 'A copy is in Shared now, where every project can use it.';
                })
              }
              testId="asset-share"
            >
              Save to Shared
            </Button>
          )}
        </div>
        <div className="fm-uses" data-testid="asset-uses">
          {shared ? (
            <p>Every project can use this one. Copy it to a project before you change it.</p>
          ) : uses === null ? (
            <p>Looking for where it is used...</p>
          ) : uses === 'failed' ? (
            <p>Nightport couldn&apos;t look for where it is used.</p>
          ) : (
            <>
              <p>{usesWords(uses)}</p>
              {uses.files.length > 0 && (
                <ul>
                  {uses.files.map((f) => (
                    <li key={f}>{r.path(f)}</li>
                  ))}
                  {uses.more > 0 && <li>and {uses.more} more</li>}
                </ul>
              )}
            </>
          )}
          <p>
            The {KIND[a.kind].word} is {r.path(a.relPath)}, last changed on{' '}
            {new Date(a.mtimeMs).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' })}.
          </p>
        </div>
      </div>
    </Dialog>
  );
}

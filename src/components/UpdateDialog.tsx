import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { UpdateStatus } from '../../electron/shared/types';
import { api, unwrap } from '../api';
import { useRedactor } from '../recording';
import { howItInstalls, installLabel, noteLines, setUpdateStatus, updatePill, useUpdates } from '../updates';
import { Icon } from './Icon';
import './whats-new.css';

const words = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** The downloaded update: what is in it, what installing stops, and the button that does it. */
export function UpdateDialog({ status, onClose }: { status: UpdateStatus; onClose(): void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const r = useRedactor();
  const [stops, setStops] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pressed, setPressed] = useState(false);
  const [slow, setSlow] = useState(false);
  const [copied, setCopied] = useState(false);
  const { offer, way, platform, failed, file } = status;
  const restarts = way === 'restart';
  const installing = pressed || status.state === 'installing';

  useLayoutEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
    // Closed before it leaves the page: that is what gives the focus back.
    return () => d?.close();
  }, []);

  // Chats finish and start while this is up.
  useEffect(() => {
    if (!restarts || installing) return;
    const ask = () => void unwrap(api.update.work()).then(setStops, () => undefined);
    ask();
    const t = setInterval(ask, 3000);
    return () => clearInterval(t);
  }, [restarts, installing]);

  useEffect(() => {
    if (!installing) return;
    const t = setTimeout(() => setSlow(true), 3000);
    return () => {
      clearTimeout(t);
      setSlow(false);
    };
  }, [installing]);

  if (!offer) return null;

  const install = () => {
    setPressed(true);
    setError(null);
    unwrap(api.update.install({ stopWork: stops !== null }))
      .then((s) => {
        setUpdateStatus(s);
        if (!restarts && platform !== 'linux-deb') onClose();
      })
      .catch((e: unknown) => {
        setError(words(e));
        void unwrap(api.update.work()).then(setStops, () => undefined);
      })
      // A restart that worked closes Nightport under this window.
      .finally(() => setPressed(false));
  };

  const command = platform === 'linux-deb' && file ? `sudo apt install '${file}'` : null;
  const shownError = error ?? status.error;

  return (
    <dialog
      ref={ref}
      className="wn-dialog up-dialog"
      aria-labelledby="up-dialog-title"
      data-testid="update-dialog"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="wn-dialog-shell">
        <header className="wn-dialog-head">
          <div>
            <h2 id="up-dialog-title">Nightport {offer.version} is ready</h2>
            <p className="up-sub">You have {status.version}. The new one is downloaded and checked.</p>
          </div>
          <button type="button" className="ghost small icon-only" aria-label="Close" onClick={onClose}>
            <Icon name="x" size={15} />
          </button>
        </header>
        <div className="wn-dialog-body">
          {failed?.version === offer.version && !shownError && (
            <p className="up-line bad" data-testid="update-failed">
              It didn&apos;t install last time, so this is still {status.version}. Try it here, or{' '}
              <a href={offer.page} target="_blank" rel="noreferrer">
                download it
              </a>{' '}
              and run it yourself.
            </p>
          )}
          {noteLines(offer.notes).length > 0 && (
            <section className="wn-version-block">
              <span className="wn-version-label">What&apos;s new</span>
              <ul className="wn-list" data-testid="update-dialog-notes">
                {noteLines(offer.notes).map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
            </section>
          )}
        </div>
        <footer className="up-foot">
          <p className="up-line" role="status">
            {installing && restarts
              ? slow && platform === 'windows'
                ? 'Waiting for Windows to allow it. Its question can be behind this window.'
                : 'Starting the installer. Nightport closes in a moment.'
              : howItInstalls(status)}
          </p>
          {command && (
            <div className="up-command">
              <code data-testid="update-command">{r.path(command)}</code>
              <button
                type="button"
                className="ghost small"
                onClick={() => void navigator.clipboard.writeText(command).then(() => setCopied(true))}
              >
                <Icon name={copied ? 'check' : 'copy'} size={14} />
                {copied ? 'Copied' : 'Copy'}
              </button>
            </div>
          )}
          {stops && !installing && (
            <p className="up-line strong" data-testid="update-stops">
              {stops}
            </p>
          )}
          {shownError && !installing && shownError !== stops && (
            <p className="up-line bad" role="alert" data-testid="update-dialog-error">
              {shownError}{' '}
              <a href={offer.page} target="_blank" rel="noreferrer">
                Open the download page
              </a>
            </p>
          )}
          <div className="up-actions">
            {status.installsAtQuit && !installing && (
              <span className="up-later">Or leave it: it installs when you quit Nightport.</span>
            )}
            <button type="button" className="secondary" onClick={onClose} data-testid="update-later">
              Later
            </button>
            <button
              type="button"
              className={stops && !installing ? 'destructive' : undefined}
              disabled={installing}
              onClick={install}
              data-testid="update-restart"
            >
              {installLabel(way, stops !== null)}
            </button>
          </div>
        </footer>
      </div>
    </dialog>
  );
}

/** In the title bar while an update waits for me; nothing otherwise. */
export function UpdatePill() {
  const status = useUpdates();
  const [open, setOpen] = useState(false);
  const label = updatePill(status);
  if (!status || !label) return null;
  return (
    <>
      <button
        type="button"
        className={`small update-pill${status.offer?.critical || status.failed ? ' warn' : ''}`}
        aria-label={`${label}: Nightport ${status.offer?.version}`}
        title={`Nightport ${status.offer?.version}: what's new, and install it`}
        onClick={() => setOpen(true)}
        data-testid="update-pill"
      >
        <span className="update-dot" aria-hidden="true" />
        <span className="btn-label">{label}</span>
      </button>
      {open && <UpdateDialog status={status} onClose={() => setOpen(false)} />}
    </>
  );
}

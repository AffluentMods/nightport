// Setup another AI proposed through Nightport's propose_setup tool: one card each, every change in
// plain words with full paths, and Approve or Deny. Nothing is made until I approve; a denied or
// ignored one changes nothing, and one left a day expires. Looks for new ones every few seconds and
// when the window comes back, since the AI writes them from outside the app.
import { useCallback, useEffect, useState } from 'react';
import type { SetupProposalCard } from '../../electron/shared/types';
import { api, unwrap } from '../api';
import { useRedactor } from '../recording';
import { Icon } from './Icon';

/** Sent after an approval made something, so lists of projects and profiles can load again. */
export const SETUP_APPLIED_EVENT = 'nightport:setup-applied';

export function SetupProposals({
  onError,
  onCountChange,
}: {
  onError(message: string): void;
  onCountChange?(count: number): void;
}) {
  const rec = useRedactor();
  const [cards, setCards] = useState<SetupProposalCard[]>([]);
  const [busy, setBusy] = useState<number | null>(null);
  const [done, setDone] = useState<string[] | null>(null);
  const load = useCallback(() => {
    void unwrap(api.setup.proposals())
      .then((next) => {
        setCards(next);
        onCountChange?.(next.length);
      })
      .catch(() => undefined);
  }, [onCountChange]);
  useEffect(() => {
    load();
    const timer = setInterval(() => {
      if (!document.hidden) load();
    }, 5000);
    window.addEventListener('focus', load);
    return () => {
      clearInterval(timer);
      window.removeEventListener('focus', load);
    };
  }, [load]);

  const decide = (id: number, approve: boolean) => {
    setBusy(id);
    void unwrap(api.setup.decideProposal({ id, approve }))
      .then((r) => {
        if (approve) {
          setDone(r.made);
          window.dispatchEvent(new CustomEvent(SETUP_APPLIED_EVENT));
        }
        load();
      })
      .catch((e: unknown) => {
        onError(e instanceof Error ? e.message : String(e));
        load();
      })
      .finally(() => setBusy(null));
  };

  if (!cards.length && !done) return null;
  return (
    <section className="setup-proposals" aria-labelledby="setup-proposals-title" data-testid="setup-proposals">
      <h2 id="setup-proposals-title">
        Setup to approve <span className="count">{cards.length}</span>
      </h2>
      {done && (
        <p className="setup-done" role="status" data-testid="setup-proposal-done">
          {done.length ? done.join(' ') : 'Nothing needed changing.'}
        </p>
      )}
      {cards.map((c) => (
        <article key={c.id} className="setup-card" data-testid={`setup-proposal-${c.id}`}>
          <p className="setup-from">
            <Icon name="sparkle" size={14} />
            Proposed by {c.source}, {new Date(c.createdAt).toLocaleString()}
          </p>
          {c.reason && <p className="setup-reason">{rec.text(c.reason)}</p>}
          <ul className="setup-lines">
            {c.lines.map((l) => (
              <li key={l}>{rec.text(l)}</li>
            ))}
          </ul>
          <p className="setup-note">Nothing changes until you approve. Keys are never part of a proposal.</p>
          <div className="row-actions">
            <button
              type="button"
              disabled={busy === c.id}
              onClick={() => decide(c.id, true)}
              data-testid={`setup-approve-${c.id}`}
            >
              Approve
            </button>
            <button
              type="button"
              className="secondary"
              disabled={busy === c.id}
              onClick={() => decide(c.id, false)}
              data-testid={`setup-deny-${c.id}`}
            >
              Deny
            </button>
          </div>
        </article>
      ))}
    </section>
  );
}

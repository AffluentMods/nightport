// The Roblox knowledge on a game's Checks page: what it would add, my yes to exactly that, and then a few of its notes
// to begin with, which open here and lead to each other. The notes are Markdown files in the game's own folder; the
// Brain has them for this project's chats while Roblox checks are on.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { BrainCard, Project, RobloxKnowledge } from '../../electron/shared/types';
import { api, unwrap } from '../api';
import { CARD_STATUS_LABEL, CARD_TYPE_LABEL } from '../brain/cardsApi';
import { Markdown } from '../components/Markdown';
import { OpenLinkContext } from '../components/snippetContext';
import { useRedactor } from '../recording';
import './adoption.css';

const said = (e: unknown) => (e instanceof Error ? e.message : String(e));
/** In the Brain they are notes. On the disk they are files, and a few of those are none of the Brain's. */
const notes = (n: number) => `${n} ${n === 1 ? 'note' : 'notes'}`;
const files = (n: number) => `${n} ${n === 1 ? 'file' : 'files'}`;

export function KnowledgePanel({
  project,
  added,
  onChanged,
}: {
  project: Project;
  /** I said yes to it before, for this very game. */
  added: boolean;
  onChanged(): void;
}) {
  const [found, setFound] = useState<RobloxKnowledge | null>(null);
  /** What would be added is on the page, for me to say yes or no to. */
  const [asking, setAsking] = useState(false);
  const [wrote, setWrote] = useState<number | null>(null);
  const [busy, setBusy] = useState<'look' | 'add' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const r = useRedactor();
  const gone = useRef(false);
  useEffect(() => {
    gone.current = false;
    return () => void (gone.current = true);
  }, []);

  const read = useCallback(async () => {
    const k = await unwrap(api.roblox.knowledge({ projectId: project.id }));
    if (!gone.current) setFound(k);
  }, [project.id]);
  // Once it is added its notes are there without asking for them.
  useEffect(() => {
    if (added) void read().catch((e: unknown) => !gone.current && setError(said(e)));
  }, [added, read]);

  const step = async (what: 'look' | 'add', todo: () => Promise<void>) => {
    setBusy(what);
    setError(null);
    try {
      await todo();
    } catch (e) {
      if (!gone.current) setError(said(e));
    } finally {
      if (!gone.current) setBusy(null);
    }
  };
  const look = () =>
    void step('look', async () => {
      setWrote(null);
      await read();
      setAsking(true);
    });
  const add = (k: RobloxKnowledge) =>
    void step('add', async () => {
      try {
        const now = await unwrap(api.roblox.addKnowledge({ projectId: project.id, fingerprint: k.fingerprint }));
        if (gone.current) return;
        setFound(now);
        setWrote(now.wrote);
        setAsking(false);
        onChanged();
      } catch (e) {
        const fresh = await read().then(
          () => true,
          () => false,
        );
        if (!fresh) setAsking(false);
        throw fresh ? new Error(`${said(e)} Below is how it is now.`) : e;
      }
    });

  const close = () => {
    setOpen(null);
    void read().catch((e: unknown) => !gone.current && setError(said(e)));
  };

  const has = found?.added ?? added;
  return (
    <section className="ov-card rbx-panel" aria-labelledby="rbx-know-title" data-testid="roblox-knowledge">
      <div className="rbx-head">
        <div className="rbx-main">
          <h2 id="rbx-know-title">{has ? 'Roblox knowledge is in the Brain' : 'Roblox knowledge'}</h2>
          <p className="check-line" data-testid="roblox-knowledge-lead">
            {has
              ? found
                ? `${notes(found.cards.count)} for this project's chats. Turning Roblox checks off takes them out of the Brain, and the files stay.`
                : 'Reading the notes...'
              : "Rules, patterns and known traps for Roblox games, as notes in the game's own folder. Nothing is added until you say so, and until then the Brain leaves out what is in knowledge/agent, also notes that were there before."}
          </p>
        </div>
        {!asking && (
          <div className="check-actions">
            <button
              type="button"
              className="secondary small"
              disabled={busy !== null}
              onClick={look}
              data-testid="roblox-knowledge-look"
            >
              {busy === 'look' ? 'Looking...' : has ? 'Look for missing notes' : 'See what it adds'}
            </button>
          </div>
        )}
      </div>
      {wrote !== null && (
        <p className="check-line" role="status" data-testid="roblox-knowledge-wrote">
          {wrote ? `Added ${files(wrote)}.` : 'Nothing was missing, so nothing was written.'}
        </p>
      )}
      {error && (
        <p className="rbx-error" role="alert" data-testid="roblox-knowledge-error">
          {r.text(error)}
        </p>
      )}
      {asking && found && (
        <Offer found={found} busy={busy} onAdd={() => add(found)} onLook={look} onNo={() => setAsking(false)} />
      )}
      {has && !asking && found && found.cards.examples.length > 0 && !open && (
        <div className="rbx-found">
          <h3>Begin with one of these</h3>
          <ul className="rbx-notes" data-testid="roblox-examples">
            {found.cards.examples.map((c) => (
              <li key={c.id}>
                <button type="button" className="ghost small" onClick={() => setOpen(c.id)}>
                  {r.text(c.title)}
                </button>
                <span className="check-line">{CARD_TYPE_LABEL[c.type]}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {has && !asking && open && found?.cards.scope && (
        <Note key={found.cards.scope} first={open} scope={found.cards.scope} onClose={close} />
      )}
    </section>
  );
}

function Offer({
  found,
  busy,
  onAdd,
  onLook,
  onNo,
}: {
  found: RobloxKnowledge;
  busy: 'look' | 'add' | null;
  onAdd(): void;
  onLook(): void;
  onNo(): void;
}) {
  const r = useRedactor();
  const n = found.missing.length;
  return (
    <div className="rbx-found" data-testid="roblox-knowledge-offer">
      {found.blocked ? (
        <div className="rbx-block is-stop" data-testid="roblox-knowledge-blocked">
          <h3>It can&rsquo;t be added like this</h3>
          <p className="check-line">{r.text(found.blocked)}</p>
        </div>
      ) : (
        <>
          <p className="rbx-count" data-testid="roblox-knowledge-count">
            {n ? `${files(n)} ${n === 1 ? 'is' : 'are'} missing.` : 'No file is missing.'}{' '}
            {found.kept
              ? `${files(found.kept)} ${found.kept === 1 ? 'is' : 'are'} there already and ${found.kept === 1 ? 'stays as it is' : 'stay as they are'}.`
              : 'None is there yet.'}
          </p>
          {n > 0 && (
            <details className="rbx-cannot">
              <summary>Which files would be added</summary>
              <ul className="rbx-files">
                {found.missing.map((f) => (
                  <li key={f}>{r.path(f)}</li>
                ))}
              </ul>
            </details>
          )}
          {!found.added && (
            <p className="check-line">
              With your yes the Brain has everything in knowledge/agent for this project&rsquo;s chats. Your own
              folders, knowledge/human and the one with your rules, are never changed and stay out of it.
            </p>
          )}
        </>
      )}
      <div className="rbx-actions">
        {!found.blocked && (n > 0 || !found.added) && (
          <button
            type="button"
            className="small"
            disabled={busy !== null}
            onClick={onAdd}
            data-testid="roblox-knowledge-add"
          >
            {busy === 'add'
              ? 'Adding...'
              : n
                ? `Add ${n} missing ${n === 1 ? 'file' : 'files'}`
                : 'Use these in the Brain'}
          </button>
        )}
        <button type="button" className="secondary small" disabled={busy !== null} onClick={onLook}>
          Look again
        </button>
        <button
          type="button"
          className="ghost small"
          disabled={busy !== null}
          onClick={onNo}
          data-testid="roblox-knowledge-no"
        >
          {n > 0 && !found.blocked ? 'Not now' : 'Close'}
        </button>
      </div>
    </div>
  );
}

type Opened = { card: BrainCard; body: string; links: Named[]; backlinks: Named[] };
type Named = { id: string; title: string };

/** Where a note's link leads, as a path in the project: null for the web, and for what leaves the project. */
export function noteAt(from: string, href: string): string | null {
  if (/^[a-z][a-z0-9+.-]*:/i.test(href) || href.startsWith('//')) return null;
  let to: string;
  try {
    to = decodeURIComponent(href.replace(/[#?].*$/, ''));
  } catch {
    return null;
  }
  if (!to) return null;
  const parts = to.startsWith('/') ? [] : from.split('/').slice(0, -1);
  for (const s of to.split('/')) {
    if (s === '..') {
      if (!parts.length) return null;
      parts.pop();
    } else if (s && s !== '.') parts.push(s);
  }
  return parts.join('/') || null;
}

/** One note, and from there the ones it leads to. */
function Note({ first, scope, onClose }: { first: string; scope: string; onClose(): void }) {
  const r = useRedactor();
  const [way, setWay] = useState([first]);
  const [note, setNote] = useState<Opened | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [byPath, setByPath] = useState<ReadonlyMap<string, string>>(new Map());
  const box = useRef<HTMLDivElement>(null);
  const id = way.at(-1)!;
  useEffect(() => {
    let mine = true;
    void unwrap(api.cards.list({ scope, limit: 2000 }))
      .then((l) => mine && setByPath(new Map(l.cards.map((c) => [c.path.toLowerCase(), c.id]))))
      // The links in the text say that they can't be followed; the lists below it still lead on.
      .catch(() => undefined);
    return () => void (mine = false);
  }, [scope]);
  useEffect(() => {
    let mine = true;
    setError(null);
    void unwrap(api.cards.get({ id }))
      .then((d) => {
        if (!mine) return;
        // Its id can mean another copy's note by now: the examples are asked for again when this is closed.
        if (d.card.scope !== scope) throw new Error("That note isn't in this project's Brain any more. Look again.");
        setNote(d);
        box.current?.focus({ preventScroll: true });
        box.current?.scrollIntoView({ block: 'nearest' });
      })
      .catch((e: unknown) => mine && setError(said(e)));
    return () => void (mine = false);
  }, [id, scope]);
  const go = useCallback((to: string) => setWay((w) => [...w, to]), []);
  const path = note?.card.path;
  const follow = useMemo(
    () => (href: string) => {
      const at = path === undefined ? null : noteAt(path, href);
      const to = at === null ? undefined : byPath.get(at.toLowerCase());
      if (to) go(to);
      else setError(`The Brain has no note at ${href}.`);
    },
    [byPath, go, path],
  );
  const list = (name: string, some: Named[], testid: string) =>
    some.length > 0 && (
      <div data-testid={testid}>
        <h3>{name}</h3>
        <ul className="rbx-notes">
          {some.slice(0, 12).map((l) => (
            <li key={l.id}>
              <button type="button" className="ghost small" onClick={() => go(l.id)}>
                {r.text(l.title)}
              </button>
            </li>
          ))}
        </ul>
      </div>
    );
  return (
    <div className="rbx-found" data-testid="roblox-note" data-note={note?.card.id} tabIndex={-1} ref={box}>
      <div className="rbx-actions">
        {way.length > 1 && (
          <button type="button" className="secondary small" onClick={() => setWay((w) => w.slice(0, -1))}>
            Back to the last note
          </button>
        )}
        <button
          type="button"
          className="secondary small"
          disabled={!note}
          onClick={() => void unwrap(api.cards.openExternal({ id })).catch((e: unknown) => setError(said(e)))}
        >
          Open the file
        </button>
        <button type="button" className="ghost small" onClick={onClose}>
          Close this note
        </button>
        {note && (
          <span className="check-line">
            {CARD_TYPE_LABEL[note.card.type]}
            {note.card.status ? `, ${CARD_STATUS_LABEL[note.card.status].toLowerCase()}` : ''}
          </span>
        )}
      </div>
      {error && (
        <p className="rbx-error" role="alert">
          {r.text(error)}
        </p>
      )}
      {note && (
        <>
          <OpenLinkContext.Provider value={follow}>
            <Markdown text={r.text(note.body)} />
          </OpenLinkContext.Provider>
          {list('Leads to', note.links, 'roblox-note-links')}
          {list('Named in', note.backlinks, 'roblox-note-backlinks')}
        </>
      )}
    </div>
  );
}

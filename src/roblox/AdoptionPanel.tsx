// Turning Roblox support on for one project, on its Checks page: first a look that changes nothing, with what was
// found, what is unclear and what is in the way, then my yes to exactly that. It also says when what lies there now
// isn't the game I said yes to.
import { useCallback, useEffect, useRef, useState } from 'react';
import type { Project, RobloxLook, RobloxState } from '../../electron/shared/types';
import { api, unwrap } from '../api';
import { useRecordingNames, useRedactor } from '../recording';
import { Icon } from '../components/Icon';
import './adoption.css';

const said = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** How Roblox support stands for a project, read again when its checks change or I come back. null: not read, or no such game. */
export function useRobloxState(projectId: number, roblox: boolean) {
  const [state, setState] = useState<RobloxState | null>(null);
  const asked = useRef(0);
  const again = useCallback(() => {
    const n = ++asked.current;
    if (!roblox) return setState(null);
    void unwrap(api.roblox.state({ projectId }))
      .then((s) => n === asked.current && setState(s))
      .catch(() => undefined);
  }, [projectId, roblox]);
  useEffect(() => {
    setState(null);
    again();
    const off = api.games.onChanged((id) => id === projectId && again());
    window.addEventListener('focus', again);
    return () => {
      asked.current++;
      off();
      window.removeEventListener('focus', again);
    };
  }, [again, projectId]);
  return { state, again };
}

/** Said in the facts already. */
const IN_FACTS = new Set(['stage-unknown', 'tools-untrusted']);

const PLACE_FROM: Record<string, string> = {
  servePlaceIds: 'in the project file',
  placeId: 'in the project file',
  marker: 'in the marker',
  weldbox: 'in WeldBox',
  nightport: 'chosen before',
};

/** The answers a look asks for. undefined: not answered. */
interface Answers {
  placeId?: number | null;
  newId?: boolean;
}

export function AdoptionPanel({
  project,
  state,
  onChanged,
}: {
  project: Project;
  state: RobloxState;
  onChanged(): void;
}) {
  const r = useRedactor();
  const [look, setLook] = useState<RobloxLook | null>(null);
  const [answers, setAnswers] = useState<Answers>({});
  const [busy, setBusy] = useState<'look' | 'on' | 'off' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const current = useRef(project.id);
  current.current = project.id;
  useEffect(() => {
    setLook(null);
    setAnswers({});
    setBusy(null);
    setError(null);
  }, [project.id]);
  useRecordingNames([state.gameId, state.name, look?.name, look?.gameId, ...(look?.ids ?? [])]);

  /** Runs one thing at a time; what comes back after I went to another project is dropped. */
  const step = async (what: 'look' | 'on' | 'off', todo: (mine: () => boolean) => Promise<void>) => {
    const id = project.id;
    const mine = () => current.current === id;
    setBusy(what);
    setError(null);
    try {
      await todo(mine);
    } catch (e) {
      if (mine()) setError(said(e));
    } finally {
      if (mine()) setBusy(null);
    }
  };
  const read = async (mine: () => boolean, useId?: string) => {
    const found = await unwrap(api.roblox.look({ projectId: project.id, ...(useId ? { useId } : {}) }));
    if (!mine()) return;
    setLook(found);
    // An answer belongs to what was asked when it was given.
    setAnswers({});
  };
  const lookAt = (useId?: string) => void step('look', (mine) => read(mine, useId));
  const turnOn = (l: RobloxLook) =>
    void step('on', async (mine) => {
      try {
        await unwrap(
          api.roblox.enable({
            projectId: project.id,
            fingerprint: l.fingerprint,
            ...(l.useId ? { useId: l.useId } : {}),
            choices: answers,
          }),
        );
        if (!mine()) return;
        setLook(null);
        onChanged();
      } catch (e) {
        // Most often it changed since the look: how it is now, and the reason above it.
        if (!mine()) return;
        const fresh = await read(mine, l.useId).then(
          () => true,
          () => (setLook(null), false),
        );
        throw fresh ? new Error(`${said(e)} Below is how it is now.`) : e;
      }
    });
  const turnOff = () =>
    void step('off', async (mine) => {
      await unwrap(api.roblox.disable({ projectId: project.id }));
      if (!mine()) return;
      setLook(null);
      onChanged();
    });

  const kind = state.refused ? 'refused' : state.on ? 'on' : 'off';
  return (
    <section
      className={`ov-card rbx-panel is-${kind}`}
      aria-labelledby="rbx-title"
      data-testid="roblox-panel"
      data-state={kind}
    >
      <div className="rbx-head">
        <div className="rbx-main">
          <h2 id="rbx-title">
            {kind === 'on'
              ? 'Roblox checks are on'
              : kind === 'off'
                ? 'Roblox checks are off for this project'
                : "This isn't the game you turned on"}
          </h2>
          {kind === 'on' && (
            <p className="check-line" data-testid="roblox-id">
              For the game {r.name(state.gameId)}. Place: {state.placeId ?? 'unknown'}. Stage:{' '}
              {state.stage ? r.text(state.stage) : 'unknown'}.
            </p>
          )}
          {kind === 'off' && (
            <p className="check-line">
              Look at the game first. Nightport shows what it found and what it doesn&rsquo;t know, and you decide.
              Nothing in the game&rsquo;s folder is changed.
              {state.gameId
                ? ` It was on before, as ${r.name(state.gameId)}, so your own folders and the Roblox notes stay out of the Brain.`
                : ''}
            </p>
          )}
          {kind === 'refused' && (
            <div role="alert" data-testid="roblox-refused">
              <p className="check-line">{r.text(state.refused)}</p>
              <p className="check-line">
                Until that is settled nothing is checked, and earlier results and proof don&rsquo;t count.
              </p>
            </div>
          )}
        </div>
        {!look && (
          <div className="check-actions">
            {state.on && (
              <button
                type="button"
                className="ghost small"
                disabled={busy !== null}
                onClick={turnOff}
                data-testid="roblox-off"
              >
                Turn off Roblox checks
              </button>
            )}
            <button
              type="button"
              className={kind === 'on' ? 'secondary small' : 'small'}
              disabled={busy !== null}
              onClick={() => lookAt()}
              data-testid="roblox-look"
            >
              {busy === 'look' ? 'Looking...' : 'Look at the game'}
            </button>
          </div>
        )}
      </div>
      {error && (
        <p className="rbx-error" role="alert" data-testid="roblox-error">
          {r.text(error)}
        </p>
      )}
      {look && (
        <Found
          look={look}
          answers={answers}
          busy={busy !== null}
          again={state.on && !state.refused}
          onAnswer={(a) => setAnswers((cur) => ({ ...cur, ...a }))}
          onUse={lookAt}
          onYes={() => turnOn(look)}
          onClose={() => {
            setLook(null);
            setError(null);
          }}
        />
      )}
      {kind === 'on' && !look && state.cannot.length > 0 && (
        <details className="rbx-cannot">
          <summary>What Nightport doesn&rsquo;t do for a Roblox game</summary>
          <ul>
            {state.cannot.map((why) => (
              <li key={why}>{why}</li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}

function Found({
  look,
  answers,
  busy,
  again,
  onAnswer,
  onUse,
  onYes,
  onClose,
}: {
  look: RobloxLook;
  answers: Answers;
  busy: boolean;
  /** It is on for this very game: only an answer is left to give. */
  again: boolean;
  onAnswer(a: Answers): void;
  /** Looks once more, with this id for a folder without a marker. */
  onUse(id?: string): void;
  onYes(): void;
  onClose(): void;
}) {
  const r = useRedactor();
  const of = (level: RobloxLook['issues'][number]['level']) => look.issues.filter((i) => i.level === level);
  const stops = of('stop');
  const asks = of('ask');
  const notes = of('note').filter((i) => !IN_FACTS.has(i.code));
  const open = asks.filter((i) =>
    i.code === 'id-unknown' ? !answers.newId : i.code === 'several-places' ? answers.placeId === undefined : true,
  );
  const { marker } = look;
  const places = [...new Map(look.places.map((p) => [p.id, p])).values()];
  const idWords = look.gameId
    ? `${r.name(look.gameId)}, ${marker.state === 'found' ? `from ${r.path(marker.file)}` : 'which Nightport kept. The game has no marker'}`
    : stops.length || asks.length
      ? 'Not settled'
      : 'None yet. Nightport makes one and keeps it in its own settings';
  const facts: [string, string][] = [
    ['Game', r.name(look.name)],
    ['Folder', r.path(look.dir)],
    ['Game id', idWords],
    ['Place', look.placeId ? String(look.placeId) : places.length > 1 ? 'More than one is named' : 'Unknown'],
    ['Stage', look.stage ? r.text(look.stage) : 'Unknown'],
    [
      'Notes',
      look.notes.human + look.notes.agent
        ? `${look.notes.human} of yours, ${look.notes.agent} by models${look.notes.more ? ', and more' : ''}`
        : 'None',
    ],
    ['Checkpoints', look.checkpoints === null ? 'Unknown' : look.checkpoints ? String(look.checkpoints) : 'None'],
    [
      'Its own tools',
      look.tools.files.length
        ? `${look.tools.files.map((f) => r.path(f)).join(', ')}${look.tools.more ? ` and ${look.tools.more} more` : ''}. Nightport uses none of them`
        : 'None',
    ],
  ];
  return (
    <div className="rbx-found" data-testid="roblox-found" data-status={look.status}>
      <h3>What Nightport found</h3>
      <dl className="rbx-facts">
        {facts.map(([name, value]) => (
          <div key={name}>
            <dt>{name}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      {stops.length > 0 && (
        <div className="rbx-block is-stop" data-testid="roblox-stops">
          <h3>It can&rsquo;t be turned on like this</h3>
          <ul>
            {stops.map((i) => (
              <li key={i.text}>{r.text(i.text)}</li>
            ))}
          </ul>
        </div>
      )}
      {/* An id is part of the look: another one can bring another stage and place. */}
      {look.useId && look.gameId === look.useId && (
        <p className="check-line rbx-chosen">
          You said that this is {r.name(look.useId)}.
          <button type="button" className="ghost small" disabled={busy} onClick={() => onUse()}>
            Choose another
          </button>
        </p>
      )}
      {!stops.length &&
        asks.map((i) => (
          <fieldset key={i.code} className="rbx-block is-ask" disabled={busy} data-testid={`roblox-ask-${i.code}`}>
            <legend>{r.text(i.text)}</legend>
            {i.code === 'which-id' &&
              look.ids.map((id) => (
                <label key={id} className="rbx-choice">
                  <input type="radio" name="rbx-id" checked={look.useId === id} onChange={() => onUse(id)} />
                  <span>It is {r.name(id)}</span>
                </label>
              ))}
            {i.code === 'id-unknown' && (
              <label className="rbx-choice">
                <input
                  type="checkbox"
                  checked={answers.newId === true}
                  onChange={(e) => onAnswer({ newId: e.target.checked })}
                />
                <span>Give it a new id. What was kept under the old one won&rsquo;t belong to it</span>
              </label>
            )}
            {i.code === 'several-places' && (
              <>
                {places.map((p) => (
                  <label key={p.id} className="rbx-choice">
                    <input
                      type="radio"
                      name="rbx-place"
                      checked={answers.placeId === p.id}
                      onChange={() => onAnswer({ placeId: p.id })}
                    />
                    <span>
                      {p.id}, {PLACE_FROM[p.from] ?? p.from}
                    </span>
                  </label>
                ))}
                <label className="rbx-choice">
                  <input
                    type="radio"
                    name="rbx-place"
                    checked={answers.placeId === null}
                    onChange={() => onAnswer({ placeId: null })}
                  />
                  <span>Leave it open</span>
                </label>
              </>
            )}
          </fieldset>
        ))}
      {notes.length > 0 && (
        <div className="rbx-block">
          <h3>Good to know</h3>
          <ul>
            {notes.map((i) => (
              <li key={i.text}>{r.text(i.text)}</li>
            ))}
          </ul>
        </div>
      )}
      {!again && !stops.length && (
        <p className="check-line" data-testid="roblox-brain-says">
          Once it is on, the Brain leaves out your own folders in this project, knowledge/human and the one with your
          rules. It also leaves out knowledge/agent until you say yes to the Roblox knowledge. That stays so if you turn
          the checks off again. The files are not touched.
        </p>
      )}
      <div className="rbx-actions">
        {again && !asks.length ? (
          <span className="check-line">
            <Icon name="check" size={16} /> It is on for this game.
          </span>
        ) : (
          !stops.length && (
            <button
              type="button"
              className="small"
              disabled={busy || open.length > 0}
              onClick={onYes}
              data-testid="roblox-on"
            >
              {again ? 'Keep this answer' : 'Turn on Roblox checks'}
            </button>
          )
        )}
        <button
          type="button"
          className="secondary small"
          disabled={busy}
          onClick={() => onUse(look.useId)}
          data-testid="roblox-look-again"
        >
          Look again
        </button>
        <button type="button" className="ghost small" disabled={busy} onClick={onClose}>
          Close this look
        </button>
        {!stops.length && open.length > 0 && (
          <span className="check-line">
            {open.length === 1 ? 'Answer the question above first.' : 'Answer the questions above first.'}
          </span>
        )}
      </div>
    </div>
  );
}

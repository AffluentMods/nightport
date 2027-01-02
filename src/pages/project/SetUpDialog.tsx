// Set up this project: Nightport looks at the folder, says what it is and suggests three things. Nothing here makes
// or changes a file of the project; what does is in the full window behind "More choices".
import { useEffect, useRef, useState } from 'react';
import type { Project } from '../../../electron/shared/types';
import type { StudioPreview } from '../../../electron/shared/game-studio';
import { WORKSPACES, type WorkspaceId } from '../../../electron/shared/workspace';
import { defaultGameStudioClient as studio } from '../../gameStudio/client';
import { phoneBeside, setPhoneBeside } from '../../chat-side';
import { useRedactor } from '../../recording';
import { Button, Card, Dialog, FailedState, LoadingState, Notice, Row, Select, Switch, Tag } from '../../ui';
import { KIND_OF, joined, say } from './words';
import './dialogs.css';

/** What the switch for the guides turns on: which guides its chats find, and what they are told of the project. */
const GUIDES: ReadonlySet<string> = new Set(['mode', 'knowledge', 'engine']);

export interface SetUpDone {
  words: string;
  /** What can be taken back with one press; null: nothing was written down. */
  runId: string | null;
  team: boolean;
}

export function SetUpDialog({
  project,
  onDone,
  onMore,
  onClose,
}: {
  project: Project;
  onDone(done: SetUpDone): void;
  /** The full window: jobs for chats, files for the project, earlier set-ups and the way back. */
  onMore(): void;
  onClose(): void;
}) {
  const r = useRedactor();
  const [plan, setPlan] = useState<StudioPreview | null>(null);
  const [kinds, setKinds] = useState<WorkspaceId[]>([]);
  const [choosing, setChoosing] = useState(false);
  const [guides, setGuides] = useState(true);
  const [phone, setPhone] = useState(() => phoneBeside(project.id));
  const [team, setTeam] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tries, setTries] = useState(0);
  const suggested = useRef(false);

  useEffect(() => {
    let alive = true;
    setError(null);
    studio
      .preview({ projectId: project.id })
      .then((p) => {
        if (!alive) return;
        const found = p.status.mode !== null ? (p.status.workspaces ?? []) : (p.detected ?? []).map((d) => d.id);
        setPlan(p);
        setKinds(found);
        setChoosing(!found.length);
        // Suggested for a phone app once. What I chose before stays as I chose it.
        if (!suggested.current && p.status.mode === null) setPhone(found.some(isPhoneKind));
        suggested.current = true;
      })
      .catch((e: unknown) => alive && setError(say(e)));
    return () => {
      alive = false;
    };
  }, [project.id, tries]);

  const name = r.name(project.name);
  const phoneApp = kinds.some(isPhoneKind);
  const phoneChanges = phoneApp && phone !== phoneBeside(project.id);
  const before = plan?.status.mode ?? null;
  const guidesOn = before !== null && plan?.status.workspaces?.join() === kinds.join();
  const is = joined(kinds.map((k) => KIND_OF[k].is));

  const setUp = async () => {
    setBusy(true);
    setError(null);
    try {
      let runId: string | null = null;
      const said: string[] = [];
      if (guides && !guidesOn) {
        const workspaces: WorkspaceId[] = kinds.length ? kinds : ['custom'];
        const choices = { workspaces, mode: before ?? (team ? ('studio' as const) : ('quick' as const)) };
        // Asked again with the choices: each change goes back with the stamp of what it was made from.
        const p = await studio.preview({ projectId: project.id, ...choices });
        const changes = p.changes
          .filter((c) => GUIDES.has(c.kind) && c.supported && !c.files.length && !c.needsSeat)
          .map(({ id, stamp }) => ({ id, stamp }));
        const made = await studio.apply({
          projectId: project.id,
          requestId: crypto.randomUUID(),
          ...choices,
          changes,
        });
        runId = made.runId;
        const failed = made.outcomes.filter((o) => o.result === 'failed');
        if (failed.length) throw new Error(failed.map((o) => `${o.label}: ${o.note ?? 'it failed'}`).join(' '));
        said.push('the guides are on');
      }
      if (phoneChanges) {
        setPhoneBeside(project.id, phone);
        said.push(phone ? 'its chats open with a phone beside them' : 'its chats open without a phone');
      }
      onDone({ words: said.length ? `${name} is set up: ${joined(said)}.` : 'Nothing had to change.', runId, team });
    } catch (e) {
      setError(say(e));
      setBusy(false);
    }
  };

  const subtitle = !plan
    ? undefined
    : !kinds.length
      ? `Nightport looked at ${name}. It could not tell what kind of project it is.`
      : guidesOn
        ? `${name} is set up. It is ${is}.`
        : `Nightport looked at ${name}. It is ${is}.`;

  return (
    <Dialog
      title="Set up this project"
      subtitle={subtitle}
      onClose={onClose}
      testId="set-up"
      footer={
        <>
          <Button onClick={onClose} testId="set-up-later">
            Not now
          </Button>
          <Button
            kind="main"
            disabled={!plan || busy || !(team || phoneChanges || (guides && !guidesOn))}
            onClick={() => void setUp()}
            testId="set-up-go"
          >
            {busy ? 'Setting it up...' : team ? 'Set it up, then pick the team' : 'Set it up'}
          </Button>
        </>
      }
    >
      {!plan && error ? (
        <FailedState
          title="Nightport couldn't look at it"
          body={r.text(error)}
          onRetry={() => setTries((n) => n + 1)}
        />
      ) : !plan ? (
        <LoadingState title="Looking at the folder" />
      ) : (
        <>
          {choosing ? (
            <label className="pd-kind">
              <span>What kind of project is it?</span>
              <Select
                value={kinds[0] ?? ''}
                onChange={(e) => setKinds(e.target.value ? [e.target.value as WorkspaceId] : [])}
                data-testid="set-up-kind"
              >
                <option value="">Something else</option>
                {WORKSPACES.filter((w) => w.id !== 'custom').map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.title}
                  </option>
                ))}
              </Select>
            </label>
          ) : (
            <Button kind="quiet" size="sm" className="pd-start" onClick={() => setChoosing(true)} testId="set-up-wrong">
              Is that not right?
            </Button>
          )}
          <Card>
            <Row
              icon="book"
              title={`Add guides for ${kinds.length ? joined(kinds.map((k) => KIND_OF[k].guides)) : KIND_OF.custom.guides}`}
              subtitle="Your AIs look things up there"
              trailing={
                guidesOn ? (
                  <Tag tone="ok" icon="check">
                    On
                  </Tag>
                ) : (
                  <Switch checked={guides} onChange={setGuides} label="Add guides" testId="set-up-guides" />
                )
              }
            />
            {phoneApp && (
              <Row
                icon="phone"
                title="Show a phone beside the chat"
                subtitle="An Android phone you connect, or one that runs on this computer"
                trailing={
                  <Switch
                    checked={phone}
                    onChange={setPhone}
                    label="Show a phone beside the chat"
                    testId="set-up-phone"
                  />
                }
              />
            )}
            <Row
              icon="users"
              title="Make a small team"
              subtitle="One leads, one builds, one tests. You pick the AIs next"
              trailing={<Switch checked={team} onChange={setTeam} label="Make a small team" testId="set-up-team" />}
            />
          </Card>
          {error && <Notice tone="danger" message={r.text(error)} testId="set-up-error" />}
          <div className="pd-line pd-apart">
            <p className="pd-note">Your files are not changed.</p>
            <Button kind="quiet" size="sm" onClick={onMore} testId="set-up-more">
              {before !== null ? 'More choices and the way back' : 'More choices'}
            </Button>
          </div>
        </>
      )}
    </Dialog>
  );
}

const isPhoneKind = (k: WorkspaceId) => k === 'mobile' || k === 'mobile-game';

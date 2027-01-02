// "Split the work": the job, and a team that is filled in from the AIs that can answer: one leads, one builds, one
// tests. Under More choices: how they work, a game's jobs, a name, and the same AIs as separate chats with no lead.
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { TrioAccount } from '../../../electron/chat/trio';
import type { Chat, Project, ProjectFolder } from '../../../electron/shared/types';
import { api, unwrap } from '../../api';
import { useModelName } from '../../components/ChatMark';
import { useDraft } from '../../components/useDraft';
import { useModelChoices, type ModelChoice } from '../../modelChoices';
import { useRecording } from '../../recording';
import {
  GAME_ROLES,
  MAX_BUILDERS,
  TEAM_ROLES,
  canJoin,
  chatSeat,
  defaultTeam,
  gameTeam,
  jobsOf,
  missingAis,
  missingWords,
  newSeat,
  roleOf,
  saveTeam,
  savedTeam,
  startTeam,
  teamOf,
  toSeat,
  useTeams,
  type SeatKey,
} from '../../teams';
import {
  Button,
  Card,
  ChoiceCard,
  Field,
  Fold,
  Icon,
  Page,
  Row,
  Segments,
  Select,
  Switch,
  TextArea,
  TextInput,
} from '../../ui';
import { Face } from './Face';
import { ProjectChip } from './ProjectChip';
import { SeatSelect } from './SeatSelect';
import { clip, titleOf } from './talk-words';
import './team.css';
import './split.css';

interface Draft {
  lead: SeatKey;
  /** `role`: one of TEAM_ROLES or GAME_ROLES. */
  builders: { seat: SeatKey; role: string }[];
}
interface Rules {
  planFirst: boolean;
  ideas: boolean;
  stopAt: number | null;
}

const STOPS = [50, 75, 90];

/** What a place does, after its AI's name: "ChatGPT builds", and a line that says what that means. */
const DOES: Record<string, { verb: string; about: string }> = {
  builder: { verb: 'builds', about: 'Writes the code' },
  tester: { verb: 'tests', about: 'Tries to break it' },
  designer: { verb: 'designs', about: 'Draws the screens first' },
  security: { verb: 'checks that it is safe', about: 'Looks for ways to misuse it' },
  writer: { verb: 'writes the words', about: 'In the app, its help and its release notes' },
};

export interface SplitPageProps {
  projects: readonly Project[];
  initialProjectId: number | null;
  /** A folder of the sidebar the team goes in; null makes a new one. */
  folder: ProjectFolder | null;
  /** Opened for separate chats, with nobody leading. */
  each?: boolean;
  isGame(projectId: number): boolean;
  onSetGameProfile(projectId: number, on: boolean): Promise<void>;
  claudeAccounts: TrioAccount[];
  onProjectAdded(project: Project): void;
  /** Made: `team` has a job already, so its page is the place to go. */
  onCreated(result: { folder: ProjectFolder; chats: Chat[] }, team: boolean): void;
  onBack?(): void;
}

export function SplitPage({
  projects,
  initialProjectId,
  folder,
  each = false,
  isGame,
  onSetGameProfile,
  claudeAccounts,
  onProjectAdded,
  onCreated,
  onBack,
}: SplitPageProps) {
  const base = useId();
  const { redactor: rec } = useRecording();
  const modelName = useModelName();
  const { choices, connected, checking } = useModelChoices(claudeAccounts);
  const [projectId, setProjectId] = useState<number | null>(initialProjectId);
  const project = projects.find((p) => p.id === projectId) ?? null;
  const [goal, setGoal] = useDraft('nightport:draft:split');
  const [kind, setKind] = useState<'team' | 'each'>(each ? 'each' : 'team');
  /** My own name for it in the sidebar; else the job's first words say it. */
  const [named, setNamed] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const making = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const said = (e: unknown) => setError(e instanceof Error ? e.message : String(e));

  // A game by its setup, the engine's files in its folder, or the switch in here: kept with the start, not before.
  const [engineIn, setEngineIn] = useState<number | null>(null);
  const [gamePicked, setGamePicked] = useState<Record<number, boolean>>({});
  const teams = useTeams();
  const [projectChats, setProjectChats] = useState<{ projectId: number; list: Chat[] } | null>(null);
  useEffect(() => {
    if (projectId === null) return;
    let live = true;
    void unwrap(api.games.status({ projectId }))
      .then((s) => live && s.info && setEngineIn(projectId))
      .catch(() => undefined);
    void unwrap(api.chats.list({ projectId }))
      .then((list) => live && setProjectChats({ projectId, list }))
      .catch(() => live && setProjectChats({ projectId, list: [] }));
    return () => {
      live = false;
    };
  }, [projectId]);
  const hasEngine = projectId !== null && engineIn === projectId;
  const gameNow = projectId !== null && isGame(projectId);
  const game = hasEngine || (projectId !== null && (gamePicked[projectId] ?? gameNow));

  /** Chats of the project that can take a place: not a helper, not in a copy, on no other team. */
  const seatChats = useMemo(
    () =>
      (projectChats?.projectId === projectId ? projectChats.list : [])
        .filter((c) => canJoin(c.provider) && c.helperOf === null && !c.worktreePath && !teamOf(teams, c.id))
        .sort((a, b) => (a.listOrd ?? -1) - (b.listOrd ?? -1)),
    [projectChats, projectId, teams],
  );

  const [forgot, setForgot] = useState(0);
  const [savedNow, setSavedNow] = useState(false);
  const saved = useMemo(
    () => savedTeam(new Set(choices.map((c) => c.key)), game),
    [choices, forgot, game], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const usual = useMemo<Draft>(() => {
    // A folder that has chats of its own starts with those.
    const here = folder ? seatChats.filter((c) => c.listFolderId === folder.id) : [];
    if (saved && here.length < 2) return { lead: saved.lead, builders: saved.builders };
    const models = choices.map((c) => ({ key: c.key, provider: c.provider, off: connected[c.key] === false }));
    if (!game) return startTeam(models, here);
    const team = defaultTeam(models, here);
    return { lead: team.lead, builders: gameTeam(team, models) };
  }, [choices, connected, seatChats, folder, saved, game]);
  const [rulesPicked, setRules] = useState<Rules | null>(null);
  const rules: Rules = rulesPicked ?? {
    planFirst: saved?.planFirst ?? true,
    ideas: saved?.ideas ?? true,
    stopAt: saved?.stopAt ?? null,
  };
  const changeRules = (part: Partial<Rules>) => {
    setRules({ ...rules, ...part });
    setSavedNow(false);
  };
  // Until I change a place myself, it follows what turns out to be connected. A game has a team of its own.
  const [mine, setMine] = useState<{ projectId: number | null; game: boolean; draft: Draft } | null>(null);
  const draft = mine?.projectId === projectId && mine.game === game ? mine.draft : usual;
  const changeDraft = (next: Draft) => {
    setMine({ projectId, game, draft: next });
    setSavedNow(false);
  };
  const [openSeat, setOpenSeat] = useState<number | null>(null);
  const places = [draft.lead, ...draft.builders.map((b) => b.seat)];
  const teamReady = Boolean(draft.lead) && draft.builders.length > 0 && draft.builders.every((b) => b.seat);
  /** Only places for new chats can be kept for another project. */
  const canSave = teamReady && places.every((s) => s.startsWith('new:'));

  // Separate chats: until I tick something myself, the usual mix follows what turns out to be connected.
  const [ticked, setTicked] = useState<Set<string> | null>(null);
  const usualMix = useMemo(() => {
    const usable = choices.filter((c) => connected[c.key] !== false);
    const on = usable.filter((c) => c.defaultOn);
    return new Set((on.length ? on : usable.slice(0, 3)).map((c) => c.key));
  }, [choices, connected]);
  const mix = ticked ?? usualMix;
  const mixed = choices.filter((c) => mix.has(c.key));

  // An AI that isn't there gives a chat that can't answer: said here, not in five dead chats.
  const seats = kind === 'team' ? places.filter(Boolean) : mixed.map((c) => newSeat(c.key));
  const missing = missingAis(seats, choices, connected, seatChats);
  const notThere =
    kind === 'team'
      ? missingWords(missing)
      : missing.size
        ? `Not connected: ${[...missing.keys()].join(', ')}. Connect in Settings, Your AIs, or leave it out.`
        : null;
  /** Only the accounts and local models are asked about; a profile with its key is ready. */
  const unsure = checking && seats.some((s) => !/^(chat|new:profile):/.test(s) && connected[s.slice(4)] === undefined);
  const why =
    notThere ??
    (unsure
      ? 'Checking which AIs can answer...'
      : projectId === null
        ? 'Pick a project first.'
        : kind === 'team' && !teamReady
          ? 'Connect an AI first, in Settings, Your AIs.'
          : kind === 'each' && !mixed.length
            ? 'Pick at least one AI.'
            : null);

  const pickFolder = async () => {
    setError(null);
    try {
      const picked = await unwrap(api.projects.pickFolder());
      if (!picked) return;
      const added = await unwrap(api.projects.add({ path: picked }));
      onProjectAdded(added);
      setProjectId(added.id);
    } catch (e) {
      said(e);
    }
  };

  const nameNow = named ?? (kind === 'team' && goal.trim() ? clip(titleOf(goal), 48) : (project?.name ?? ''));
  const start = async () => {
    if (projectId === null || why || making.current) return;
    making.current = true;
    setBusy(true);
    setError(null);
    try {
      // What the switch says goes with the team, so it starts with a game's rules and checks (or without).
      if (!hasEngine && game !== gameNow) await onSetGameProfile(projectId, game);
      const where = {
        projectId,
        folderId: folder ? folder.id : null,
        folderName: folder ? undefined : nameNow.trim().slice(0, 60) || project?.name || 'Team',
      };
      if (kind === 'team') {
        const specs = new Map(choices.map((c) => [c.key, c.spec]));
        const [lead, ...builders] = places.map((k) => toSeat(k, specs));
        if (!lead || builders.some((b) => !b)) throw new Error('Choose who leads and who builds.');
        const made = await unwrap(
          api.teams.create({
            ...where,
            lead,
            builders: builders.filter((b) => b !== null),
            jobs: jobsOf(draft.builders.map((b) => b.role)),
            ...rules,
            goal: goal.trim() || undefined,
          }),
        );
        const sent = Boolean(goal.trim());
        setGoal('');
        onCreated(made, sent);
      } else
        onCreated(
          await unwrap(api.projectFolders.createHivemind({ ...where, members: mixed.map((c) => c.spec) })),
          false,
        );
    } catch (e) {
      said(e);
      making.current = false;
      setBusy(false);
    }
  };

  const whoIs = (seat: SeatKey): { name: string; provider?: ModelChoice['provider']; chat?: Chat } => {
    const chat = seatChats.find((c) => chatSeat(c.id) === seat);
    if (chat) return { name: `${modelName(chat)} (${rec.name(chat.title)})`, chat };
    const model = choices.find((c) => newSeat(c.key) === seat);
    return model ? { name: model.label, provider: model.provider } : { name: 'Nobody yet' };
  };
  const place = (i: number, seat: SeatKey, role: string | null) => {
    const who = whoIs(seat);
    const does = role === null ? { verb: 'leads', about: 'Plans, hands out, checks' } : DOES[role];
    const job = role === null ? null : (roleOf(role) ?? TEAM_ROLES[0]!);
    const open = openSeat === i;
    return (
      // A place has no name of its own: its number is what it is.
      <div key={i} className="seat-row">
        <Row
          leading={
            <Face
              who={{ provider: who.provider ?? who.chat?.provider ?? 'api', claudeAccount: who.chat?.claudeAccount }}
            />
          }
          title={does ? `${who.name} ${does.verb}` : `${who.name}: ${job?.name ?? ''}`}
          subtitle={does?.about ?? job?.about}
          trailing={
            <Button
              size="sm"
              aria-expanded={open}
              aria-label={open ? 'Close' : role === null ? 'Change who leads' : `Change place ${i}: ${who.name}`}
              onClick={() => setOpenSeat(open ? null : i)}
              testId={i === 0 ? 'team-change-lead' : `team-change-${i}`}
            >
              {open ? 'Close' : 'Change'}
            </Button>
          }
        />
        {open && (
          <div className="seat-panel">
            <div className="seat-field">
              <label htmlFor={`${base}who${i}`}>Who</label>
              <SeatSelect
                id={`${base}who${i}`}
                value={seat}
                onPick={(to) =>
                  changeDraft(
                    i === 0
                      ? { ...draft, lead: to }
                      : { ...draft, builders: draft.builders.map((b, j) => (j === i - 1 ? { ...b, seat: to } : b)) },
                  )
                }
                choices={choices}
                connected={connected}
                chats={seatChats}
                taken={places}
                testId={i === 0 ? 'team-lead' : `team-builder-${i}`}
              />
            </div>
            {job && (
              <>
                <div className="seat-field">
                  <label htmlFor={`${base}job${i}`}>Its job</label>
                  <Select
                    id={`${base}job${i}`}
                    value={job.id}
                    onChange={(e) =>
                      changeDraft({
                        ...draft,
                        builders: draft.builders.map((b, j) => (j === i - 1 ? { ...b, role: e.target.value } : b)),
                      })
                    }
                    data-testid={`team-role-${i}`}
                  >
                    {TEAM_ROLES.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.name}
                      </option>
                    ))}
                    <optgroup label="For a game">
                      {GAME_ROLES.map((r) => (
                        <option key={r.id} value={r.id}>
                          {r.name}
                        </option>
                      ))}
                    </optgroup>
                  </Select>
                </div>
                {job.about && <p className="seat-note">{job.about}</p>}
                <div>
                  <Button
                    size="sm"
                    icon="x"
                    disabled={draft.builders.length === 1}
                    title={draft.builders.length === 1 ? 'A team needs one that builds' : undefined}
                    onClick={() => {
                      changeDraft({ ...draft, builders: draft.builders.filter((_, j) => j !== i - 1) });
                      setOpenSeat(null);
                    }}
                    testId={`team-remove-${i}`}
                  >
                    Take it off
                  </Button>
                </div>
              </>
            )}
          </div>
        )}
      </div>
    );
  };
  // One more on an AI that has no place yet, else on what the last one is.
  const more = ((): SeatKey => {
    const free = choices.find(
      (c) => canJoin(c.provider) && connected[c.key] !== false && !places.includes(newSeat(c.key)) && c.defaultOn,
    );
    const last = draft.builders.at(-1)?.seat;
    return free
      ? newSeat(free.key)
      : last?.startsWith('new:')
        ? last
        : newSeat(choices.find((c) => canJoin(c.provider) && connected[c.key] !== false)?.key ?? '');
  })();

  return (
    <Page
      title="Split the work"
      subtitle="You talk to one lead. It hands out the parts and checks them."
      testId="hivemind-page"
      {...(onBack ? { back: { label: 'Team up', onClick: onBack } } : {})}
    >
      {kind === 'team' ? (
        <>
          <Field label="What is the job?" htmlFor={`${base}g`}>
            <TextArea
              id={`${base}g`}
              value={goal}
              autoFocus
              maxLength={20000}
              placeholder="For example: add sign-in, with tests and a help page"
              onChange={(e) => setGoal(e.target.value)}
              testId="team-goal"
            />
          </Field>
          <section aria-labelledby={`${base}t`}>
            <h2 className="tu-h" id={`${base}t`}>
              Your team
            </h2>
            <Card testId="team-seats">
              {place(0, draft.lead, null)}
              {draft.builders.map((b, i) => place(i + 1, b.seat, b.role))}
              <div className="seat-row">
                <Row
                  icon="plus"
                  title="Add one more"
                  {...(draft.builders.length >= MAX_BUILDERS ? { subtitle: 'The team is full' } : {})}
                  disabled={draft.builders.length >= MAX_BUILDERS || more === newSeat('')}
                  onClick={() => {
                    changeDraft({ ...draft, builders: [...draft.builders, { seat: more, role: 'builder' }] });
                    setOpenSeat(draft.builders.length + 1);
                  }}
                  testId="team-add-builder"
                />
              </div>
            </Card>
          </section>
        </>
      ) : (
        <section aria-labelledby={`${base}e`}>
          <h2 className="tu-h" id={`${base}e`}>
            Which AIs get a chat?
          </h2>
          {choices.length === 0 && <p className="tu-hint">No AI is set up yet. Add one in Settings, Your AIs first.</p>}
          <div className="split-each">
            {choices.map((c) => {
              const on = mix.has(c.key);
              const off = connected[c.key] === false;
              return (
                <ChoiceCard
                  key={c.key}
                  multi
                  selected={on}
                  leading={<Face who={{ provider: c.provider, profileId: c.key.replace(/^profile:/, '') }} dim={off} />}
                  title={c.label}
                  subtitle={off ? <span data-testid={`hivemind-off-${c.key}`}>Not connected</span> : c.sub}
                  trailing={on ? <Icon name="check" size={16} className="tu-picked" /> : null}
                  onClick={() => {
                    const next = new Set(mix);
                    if (on) next.delete(c.key);
                    else next.add(c.key);
                    setTicked(next);
                  }}
                  testId={`hivemind-model-${c.key}`}
                />
              );
            })}
          </div>
          <div className="tu-buttons split-quick">
            <Button kind="quiet" size="sm" onClick={() => setTicked(new Set(choices.map((c) => c.key)))}>
              All of them
            </Button>
            <Button kind="quiet" size="sm" onClick={() => setTicked(null)}>
              The usual ones
            </Button>
          </div>
        </section>
      )}

      <Fold
        summary="More choices: see the plan first, when it stops, a game's jobs, chats with no lead"
        testId="hivemind-more"
      >
        <Card>
          <Row
            className="tu-choice"
            title="Who leads"
            subtitle={
              kind === 'team'
                ? 'One plans and checks, and you talk to that one'
                : 'Nobody: each AI gets a chat of its own on the same project'
            }
            trailing={
              <Segments
                label="Who leads"
                value={kind}
                onChange={(v) => setKind(v === 'each' ? 'each' : 'team')}
                options={[
                  { value: 'team', label: 'One of them', testId: 'hivemind-kind-team' },
                  { value: 'each', label: 'Nobody', testId: 'hivemind-kind-each' },
                ]}
              />
            }
          />
          {kind === 'team' && (
            <>
              <Row
                title="Show me the plan first"
                subtitle="Nobody builds until you have read it and pressed Start building"
                trailing={
                  <Switch
                    label="Show me the plan first"
                    checked={rules.planFirst}
                    onChange={(planFirst) => changeRules({ planFirst })}
                    testId="team-plan-first"
                  />
                }
              />
              <Row
                title="The lead may ask other AIs for ideas"
                subtitle="In short talks that end by themselves, up to 5 a day. Off: it asks you each time"
                trailing={
                  <Switch
                    label="The lead may ask other AIs for ideas"
                    checked={rules.ideas}
                    onChange={(ideas) => changeRules({ ideas })}
                    testId="team-ideas"
                  />
                }
              />
              <Row
                className="tu-choice"
                title={<label htmlFor={`${base}stop`}>Stop and ask me</label>}
                subtitle="When a weekly plan the team uses gets this full. What is running still finishes"
                trailing={
                  <Select
                    id={`${base}stop`}
                    value={rules.stopAt ?? ''}
                    onChange={(e) => changeRules({ stopAt: Number(e.target.value) || null })}
                    data-testid="team-stop-at"
                  >
                    <option value="">Never</option>
                    {STOPS.map((n) => (
                      <option key={n} value={n}>
                        At {n}%
                      </option>
                    ))}
                  </Select>
                }
              />
            </>
          )}
          {projectId !== null && (
            <Row
              title="This project is a game"
              subtitle={
                hasEngine
                  ? "There is a game engine's project in this folder, so it gets game jobs and checks"
                  : 'The team gets game jobs and checks, also while the folder is still empty'
              }
              trailing={
                <Switch
                  label="This project is a game"
                  checked={game}
                  disabled={busy || hasEngine}
                  onChange={(on) => {
                    setGamePicked({ ...gamePicked, [projectId]: on });
                    if (on) setKind('team');
                    setSavedNow(false);
                  }}
                  testId="hivemind-game-toggle"
                />
              }
            />
          )}
          {!folder && (
            <Row
              className="tu-choice"
              title={<label htmlFor={`${base}n`}>Name in the sidebar</label>}
              subtitle="Its chats are kept together under this"
              trailing={
                <TextInput
                  id={`${base}n`}
                  className="split-name"
                  value={rec.on ? rec.name(nameNow) : (named ?? '')}
                  placeholder={rec.name(nameNow) || 'My project'}
                  readOnly={rec.on}
                  title={rec.on ? 'Turn off recording mode to change it' : undefined}
                  maxLength={60}
                  onChange={(e) => !rec.on && setNamed(e.target.value || null)}
                  testId="hivemind-folder-name"
                />
              }
            />
          )}
        </Card>
        {kind === 'team' && (
          <div className="tu-buttons split-quick">
            <Button
              kind="quiet"
              size="sm"
              disabled={!canSave || savedNow}
              title={canSave ? 'The next team starts like this one' : 'Only new chats can be saved for another team'}
              onClick={() => {
                saveTeam({ ...draft, ...rules }, game);
                setSavedNow(true);
              }}
              testId="team-save"
            >
              {savedNow ? 'Saved for next time' : 'Save this team for next time'}
            </Button>
            {saved && (
              <Button
                kind="quiet"
                size="sm"
                title="Forgets the team you saved"
                onClick={() => {
                  saveTeam(null, game);
                  setForgot((n) => n + 1);
                  setMine(null);
                  setRules(null);
                  setSavedNow(false);
                }}
                testId="team-usual"
              >
                Back to the usual team
              </Button>
            )}
          </div>
        )}
      </Fold>

      {error && (
        <p className="split-error" role="alert" data-testid="hivemind-error">
          {error}
        </p>
      )}
      <div className="tu-go">
        <ProjectChip
          projects={projects}
          value={projectId}
          onChange={setProjectId}
          onAddFolder={() => void pickFolder()}
          testId="hivemind-project"
        />
        <span className="tu-go-why" role="status" data-testid="hivemind-missing">
          {why ?? (kind === 'team' && !goal.trim() ? 'No job yet: you can tell the lead in its chat.' : '')}
        </span>
        <Button
          kind="main"
          size="lg"
          disabled={busy || why !== null}
          onClick={() => void start()}
          testId="hivemind-submit"
        >
          {busy
            ? 'Starting'
            : kind === 'team'
              ? 'Start the team'
              : `Make ${mixed.length} ${mixed.length === 1 ? 'chat' : 'chats'}`}
        </Button>
      </div>
      {folder && <p className="tu-hint">It goes in the folder {rec.name(folder.name)}.</p>}
    </Page>
  );
}

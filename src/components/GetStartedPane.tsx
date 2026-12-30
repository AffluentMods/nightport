import { useEffect, useMemo, useRef, useState } from 'react';
import type { ModelRef, Project, SetupPasteClientId, TaskDomain } from '../../electron/shared/types';
import { api, unwrap } from '../api';
import {
  EMPTY_INVENTORY,
  NIGHTPORT_ONBOARDING,
  recommend,
  setupPrompt,
  type ClaudePlan,
  type CreativeTool,
  type Focus,
  type Inventory,
  type NextStep,
  type OnboardingConfig,
} from '../getStarted/recommend';
import { skillChanges, skillTitle } from '../getStarted/starterSkills';
import { ToolMap } from './ToolMap';
import { NO_LIVE_TOOLS, stepStatus, type LiveTools } from '../getStarted/liveStatus';
import {
  clearWizardState,
  defaultWizardState,
  loadWizardState,
  saveWizardState,
  type Step,
  type WizardState,
} from '../getStarted/wizardState';
import { useProfilesStore } from '../public-ui/profilesStore';
import { useRedactor } from '../recording';
import { Icon, ModelDot, type IconName } from './Icon';
import { Select } from './Select';
import './get-started.css';

/** Set once Get Started was finished or put away, so Home stops offering it. */
export const GET_STARTED_DONE_KEY = 'nightport.getStarted.done';

export function getStartedDone(): boolean {
  try {
    return localStorage.getItem(GET_STARTED_DONE_KEY) === '1';
  } catch {
    return false;
  }
}

export function markGetStartedDone(): void {
  try {
    localStorage.setItem(GET_STARTED_DONE_KEY, '1');
  } catch {
    // Private storage off: Home just keeps offering it.
  }
}

const STEPS = ['Connect an AI', 'What you build', 'First task', 'Let your AI do it'] as const;

const PLANS: { id: ClaudePlan; label: string }[] = [
  { id: 'none', label: 'No plan' },
  { id: 'pro', label: 'Pro' },
  { id: 'max', label: 'Max' },
  { id: 'ultra', label: 'Ultra' },
  { id: 'team', label: 'Team' },
];

const TOOLS: { id: CreativeTool; label: string }[] = [
  { id: 'tripo', label: 'Tripo3D' },
  { id: 'meshy', label: 'Meshy' },
  { id: 'elevenlabs', label: 'ElevenLabs' },
  { id: 'blender', label: 'Blender' },
  { id: 'roblox-studio', label: 'Roblox Studio' },
];

const FOCUS: { id: Focus; label: string; brings: string; icon: IconName }[] = [
  { id: 'phone-app', label: 'A phone app', brings: 'Device preview, store pictures, release checklist', icon: 'phone' },
  {
    id: 'website',
    label: 'A website or web app',
    brings: 'Screen design, accessibility, clear wording',
    icon: 'globe',
  },
  {
    id: 'software',
    label: 'A program or a tool',
    brings: 'Speed, safe clean-ups, docs that stay true',
    icon: 'terminal',
  },
  { id: 'mobile-games', label: 'A game', brings: '3D models, sounds, performance checks', icon: 'play' },
  { id: 'roblox', label: 'A Roblox game', brings: 'Roblox Studio, 3D models, performance checks', icon: 'city' },
  { id: 'research', label: 'Research, docs or writing', brings: 'Sourced answers, plain wording', icon: 'file' },
];

/** A first job that reads and changes nothing: the chat opens on Plan only with these words in its box. */
const FIRST_TASKS: { key: string; title: string; what: string; words: string }[] = [
  {
    key: 'tour',
    title: 'Tour my project',
    what: 'Explains how it is built and where to start.',
    words:
      'Give me a tour of this project in plain words: what it does, how it is put together, and the three files I should open first. Only read, change nothing.',
  },
  {
    key: 'three',
    title: 'Find three things worth fixing',
    what: 'Lists each with its file and the reason.',
    words:
      'Find the three things in this project most worth fixing. For each: what is wrong, which file and line, why it matters, and how big the fix is. Only read, change nothing.',
  },
];

const DOMAIN_NAMES: Record<TaskDomain, string> = {
  coding: 'Coding',
  architecture: 'Planning',
  ui_vision: 'UI and screenshots',
  art_3d: 'Art and 3D',
  audio: 'Audio',
  playtest: 'Playtesting',
  security_review: 'Reviews',
  boilerplate: 'Routine work',
};

const PROVIDER_LABEL: Record<string, string> = {
  claude: 'Claude',
  'claude-api': 'Claude (API key)',
  codex: 'Codex',
  gemini: 'Gemini',
  ollama: 'Ollama',
  api: 'API profile',
};

const CLIENTS: { id: SetupPasteClientId; label: string }[] = [
  { id: 'claude', label: 'Claude Code' },
  { id: 'codex', label: 'Codex' },
  { id: 'gemini', label: 'Gemini CLI' },
  { id: 'cursor', label: 'Cursor' },
  { id: 'other', label: 'Other (MCP settings)' },
];

interface Found {
  claudeCli: boolean;
  codexCli: boolean;
  geminiCli: boolean;
  ollamaModels: string[];
  ollamaDetail: string;
}

export function GetStartedPane({
  config = NIGHTPORT_ONBOARDING,
  onOpenSettingsAt,
  onOpenPage,
  projects,
  projectId,
  onAddProject,
  onFirstTask,
  onHuddle,
  onDone,
  onError,
  settingsOpen = false,
}: {
  config?: OnboardingConfig;
  /** Settings is open over this page: when it closes, what's connected is read again. */
  settingsOpen?: boolean;
  onOpenSettingsAt(anchor: string): void;
  onOpenPage(page: 'artwork' | 'create' | 'notes' | 'orchestrator'): void;
  /** The project open in the shell, or the one a first task starts on. */
  projects: Project[];
  projectId: number | null;
  onAddProject(): void;
  /** A new chat that can only read, with these words in its box, not sent. */
  onFirstTask(projectId: number, words: string): void;
  /** Two AIs on one question, in a new chat of the project. */
  onHuddle(projectId: number): void;
  onDone(): void;
  onError(message: string): void;
}) {
  const store = useProfilesStore();
  // Where I was and what I picked, kept across leaving the page (wizardState.ts).
  const [wiz, setWiz] = useState<WizardState>(() => loadWizardState(!!config.robloxMode));
  const update = (patch: Partial<WizardState>) =>
    setWiz((cur) => {
      const next = { ...cur, ...patch };
      saveWizardState(next);
      return next;
    });
  const { step, seen, plan, creative, focus, client, applied, skillsOn } = wiz;
  const paneRef = useRef<HTMLElement>(null);
  const r = useRedactor();
  const setStep = (s: Step) => {
    update({ step: s, seen: seen.includes(s) ? seen : [...seen, s] });
    paneRef.current?.scrollTo({ top: 0 });
  };
  const setPlan = (plan: ClaudePlan) => update({ plan });
  const setCreative = (creative: CreativeTool[]) => update({ creative });
  const [taskProject, setTaskProject] = useState('');
  const taskIn = projects.find((p) => p.id === (Number(taskProject) || projectId)) ?? projects[0] ?? null;
  // The skills that fit what I build are made Always ready as I pick, and go back when I unpick. One
  // after the other, so two quick presses can't cross.
  const skillsTurn = useRef<Promise<void>>(Promise.resolve());
  const skillsMine = useRef(skillsOn);
  const setFocus = (focus: Focus[]) => {
    update({ focus });
    skillsTurn.current = skillsTurn.current.then(async () => {
      try {
        const { cards } = await unwrap(api.skills.list());
        const { on, off, mine } = skillChanges(focus, cards, skillsMine.current);
        for (const name of on) await unwrap(api.skills.setMode({ name, mode: 'always' }));
        for (const name of off) await unwrap(api.skills.setMode({ name, mode: 'fits' }));
        skillsMine.current = mine;
        // Written at once: the page may be gone before a state update would save it.
        saveWizardState({ ...loadWizardState(!!config.robloxMode), skillsOn: mine });
        setWiz((cur) => ({ ...cur, skillsOn: mine }));
      } catch (e) {
        onError(e instanceof Error ? e.message : String(e));
      }
    });
  };
  const setClient = (client: SetupPasteClientId) => update({ client });
  const setApplied = (applied: WizardState['applied']) => update({ applied });
  const startOver = () => {
    // The skills it turned on go back too, before what it remembers of them is cleared.
    setFocus([]);
    void skillsTurn.current.then(() => {
      clearWizardState();
      setWiz(defaultWizardState(!!config.robloxMode));
    });
    paneRef.current?.scrollTo({ top: 0 });
  };
  const [found, setFound] = useState<Found | null>(null);
  const [live, setLive] = useState<LiveTools>(NO_LIVE_TOOLS);
  const [vaultRoot, setVaultRoot] = useState<string | null>(null);
  const [savedMatrix, setSavedMatrix] = useState<{ taskDomain: TaskDomain; ranking: ModelRef[] }[] | null>(null);
  const [applying, setApplying] = useState(false);
  const [connectCommand, setConnectCommand] = useState('');
  const [copied, setCopied] = useState(false);

  const detect = async (again = false) => {
    try {
      const [status, clients] = await Promise.all([
        unwrap(api.providers.status({ again })).catch(() => []),
        unwrap(api.setup.detectClients({ again })).catch(() => []),
      ]);
      const ok = (id: string) => status.some((s) => s.id === id && s.ok);
      const ollama = clients.find((c) => c.id === 'ollama');
      setFound({
        claudeCli: ok('claude'),
        codexCli: ok('codex'),
        geminiCli: ok('gemini'),
        ollamaModels: ollama?.models ?? [],
        ollamaDetail: ollama?.detail ?? 'Not found',
      });
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    }
  };

  /** My tool servers and Create Studio keys, as they are now (for Next steps). */
  const readLive = async () => {
    const [mcp, create] = await Promise.all([
      unwrap(api.mcp.list()).catch(() => null),
      unwrap(api.createStudio.providers()).catch(() => []),
    ]);
    setLive({
      servers: mcp?.servers ?? [],
      createKeys: create.filter((p) => p.configured).map((p) => p.provider),
    });
  };

  // Back from Settings (a key added, a server turned on): read it all again.
  const wasOpen = useRef(settingsOpen);
  useEffect(() => {
    if (wasOpen.current && !settingsOpen) {
      void detect();
      void store.refresh();
      void readLive();
    }
    wasOpen.current = settingsOpen;
  }, [settingsOpen]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    void detect();
    void readLive();
    void store.refresh();
    unwrap(api.vault.info())
      .then((v) => setVaultRoot(v.root))
      .catch(() => setVaultRoot(null));
    unwrap(api.orchestrator.state())
      .then((s) => setSavedMatrix(s.matrix))
      .catch(() => setSavedMatrix(null));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    let live = true;
    unwrap(api.setup.pasteText({ id: client }))
      .then((t) => live && setConnectCommand(t.command || t.prompt))
      .catch(() => live && setConnectCommand(''));
    return () => {
      live = false;
    };
  }, [client]);

  const keys = useMemo(() => {
    const kinds = store.connections.map((c) => c.kind);
    return {
      anthropic: kinds.includes('anthropic'),
      openai: kinds.includes('openai'),
      gemini: kinds.includes('gemini'),
      openRouter: store.connections.some((c) => c.kind === 'openai-compatible'),
    };
  }, [store.connections]);

  const inv: Inventory = useMemo(
    () => ({
      ...EMPTY_INVENTORY,
      claudePlan: plan,
      claudeCli: found?.claudeCli ?? false,
      claudeKey: keys.anthropic,
      codexCli: found?.codexCli ?? false,
      openaiKey: keys.openai,
      geminiCli: found?.geminiCli ?? false,
      geminiKey: keys.gemini,
      ollamaModels: found?.ollamaModels ?? [],
      openRouter: keys.openRouter,
      creative,
      focus,
    }),
    [plan, found, keys, creative, focus],
  );
  const rec = useMemo(() => recommend(inv, config), [inv, config]);
  const prompt = useMemo(
    () =>
      setupPrompt({
        inv,
        connectCommand: connectCommand || '(Nightport could not build the command)',
        clientName: client,
        config,
      }),
    [inv, connectCommand, client, config],
  );

  const hadOrder = (savedMatrix ?? []).some((r) => r.ranking.length > 0);

  const apply = async () => {
    setApplying(true);
    try {
      const before = savedMatrix ?? [];
      for (const [domain, ranking] of Object.entries(rec.matrix) as [TaskDomain, ModelRef[]][]) {
        await unwrap(api.orchestrator.setMatrix({ taskDomain: domain, ranking }));
      }
      const now = await unwrap(api.orchestrator.state());
      setSavedMatrix(now.matrix);
      setApplied({ before });
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    } finally {
      setApplying(false);
    }
  };

  const undo = async () => {
    if (!applied) return;
    try {
      for (const row of applied.before) {
        if (row.taskDomain in rec.matrix) await unwrap(api.orchestrator.setMatrix(row));
      }
      const now = await unwrap(api.orchestrator.state());
      setSavedMatrix(now.matrix);
      setApplied(null);
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    }
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(prompt);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      onError('Nightport could not copy to the clipboard. Select the text and copy it yourself.');
    }
  };

  const go = (s: NextStep['target']) => {
    if (s === 'connections') onOpenSettingsAt('settings-connections');
    else if (s === 'voice') onOpenSettingsAt('voice-settings');
    else if (s === 'tools') onOpenSettingsAt('mcp-servers');
    else if (s === 'create') onOpenPage('create');
    else if (s === 'assets') onOpenPage('artwork');
    else onOpenPage('notes');
  };

  const toggle = <T,>(list: T[], v: T): T[] => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);

  const finished = () => {
    markGetStartedDone();
    // Run again, it opens on the first step with my picks still there. Saved now: the page closes
    // before a state update would run.
    saveWizardState({ ...wiz, step: 0 });
  };
  const finish = () => {
    finished();
    onDone();
  };

  return (
    <section ref={paneRef} className="gs-pane" data-testid="get-started" aria-label="Get started">
      <div className="gs-inner">
        <header className="gs-head">
          <div className="gs-head-row">
            <h1>Set up {config.appName}</h1>
            {(step !== 0 || seen.length > 1 || plan !== 'none' || applied) && (
              <button
                type="button"
                className="link-button gs-start-over"
                onClick={startOver}
                data-testid="gs-start-over"
              >
                Start over
              </button>
            )}
          </div>
          <p className="gs-lead">Three steps, about two minutes. You can skip any of them and come back any time.</p>
        </header>
        <ToolMap
          live={live}
          creative={creative}
          onMcp={() => onOpenSettingsAt('mcp-servers')}
          onCreate={() => onOpenPage('create')}
        />

        {step !== 3 && (
          <button type="button" className="gs-ai-card" onClick={() => setStep(3)} data-testid="gs-ai-path">
            <Icon name="sparkle" size={16} />
            <span className="gs-ai-text">
              <strong>Too much to set up? Let your AI do it.</strong>
              <span>Copy one prompt into Claude, ChatGPT, Gemini or Cursor, and it walks you through it.</span>
            </span>
            <Icon name="chevronRight" size={15} />
          </button>
        )}

        <ol className="gs-steps" aria-label="Steps">
          {STEPS.slice(0, 3).map((label, i) => (
            <li key={label}>
              <button
                type="button"
                className={`gs-step${step === i ? ' active' : ''}${i !== step && seen.includes(i as Step) ? ' done' : ''}`}
                aria-current={step === i ? 'step' : undefined}
                onClick={() => setStep(i as Step)}
                data-testid={`gs-step-${i}`}
              >
                <span className="gs-step-num" aria-hidden="true">
                  {i !== step && seen.includes(i as Step) ? <Icon name="check" size={12} /> : i + 1}
                </span>
                {label}
              </button>
            </li>
          ))}
        </ol>

        {step === 0 && (
          <div className="gs-body">
            <div className="gs-card">
              <div className="gs-card-head">
                <h2>Found on this computer</h2>
                <button
                  type="button"
                  className="ghost small"
                  onClick={() => {
                    void detect(true);
                    void readLive();
                  }}
                  data-testid="gs-recheck"
                >
                  <Icon name="refresh" size={13} />
                  Check again
                </button>
              </div>
              <ul className="gs-rows" data-testid="gs-found">
                <FoundRow provider="claude" name="Claude Code" ok={found?.claudeCli} okText="Signed in" />
                <FoundRow provider="codex" name="Codex (ChatGPT plan)" ok={found?.codexCli} okText="Signed in" />
                <FoundRow provider="gemini" name="Antigravity (Gemini)" ok={found?.geminiCli} okText="Signed in" />
                <FoundRow
                  provider="ollama"
                  name="Ollama (local, free)"
                  ok={found ? found.ollamaModels.length > 0 : undefined}
                  okText={found?.ollamaModels.length ? found.ollamaModels.slice(0, 3).join(', ') : ''}
                  missText={found?.ollamaDetail}
                />
                <FoundRow
                  provider="api"
                  name="API keys"
                  ok={found ? Object.values(keys).some(Boolean) : undefined}
                  okText={[
                    keys.anthropic && 'Anthropic',
                    keys.openai && 'OpenAI',
                    keys.gemini && 'Gemini',
                    keys.openRouter && 'OpenRouter or compatible',
                  ]
                    .filter(Boolean)
                    .join(', ')}
                  missText="None saved"
                />
              </ul>
              <p className="gs-note">
                One is enough. Missing one? Sign in to its app, then press Check again, or{' '}
                <button
                  type="button"
                  className="gs-link"
                  onClick={() => onOpenSettingsAt('settings-connections')}
                  data-testid="gs-open-connections"
                >
                  add a key in Connections
                </button>
                .
              </p>
            </div>

            <div className="gs-card">
              <h2>Your Claude plan</h2>
              <div className="gs-seg" role="radiogroup" aria-label="Your Claude plan">
                {PLANS.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    role="radio"
                    aria-checked={plan === p.id}
                    className={plan === p.id ? 'selected' : ''}
                    onClick={() => setPlan(p.id)}
                    data-testid={`gs-plan-${p.id}`}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
              {rec.creditsTip && (
                <CreditsTip
                  amount={rec.creditsTip}
                  plan={plan}
                  onAddKey={() => onOpenSettingsAt('settings-connections')}
                />
              )}
            </div>

            <div className="gs-foot">
              <button type="button" className="ghost" onClick={finish} data-testid="gs-skip">
                Skip for now
              </button>
              <button type="button" className="primary" onClick={() => setStep(1)} data-testid="gs-next">
                Next: what you build
              </button>
            </div>
          </div>
        )}

        {step === 1 && (
          <div className="gs-body">
            <div className="gs-card">
              <h2 id="gs-focus-title">What do you build most?</h2>
              <p className="gs-note">Pick all that fit. The matching skills are made ready for every new chat.</p>
              <div className="gs-builds" role="group" aria-labelledby="gs-focus-title">
                {FOCUS.map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    className={`gs-build${focus.includes(f.id) ? ' selected' : ''}`}
                    aria-pressed={focus.includes(f.id)}
                    onClick={() => setFocus(toggle(focus, f.id))}
                    data-testid={`gs-focus-${f.id}`}
                  >
                    <Icon name={focus.includes(f.id) ? 'check' : f.icon} size={18} />
                    <span>
                      <strong>{f.label}</strong>
                      <span>{f.brings}</span>
                    </span>
                  </button>
                ))}
              </div>
              {skillsOn.length > 0 && (
                <p className="gs-note" role="status" data-testid="gs-skills">
                  Ready in every new chat: {skillsOn.map(skillTitle).join(', ')}. Change them any time in Skills.
                </p>
              )}
            </div>

            <div className="gs-card">
              <h2>Tools you use</h2>
              <ChipGroup
                label="Tools you use"
                items={TOOLS}
                picked={creative}
                onToggle={(id) => setCreative(toggle(creative, id))}
                testPrefix="gs-tool"
              />
            </div>

            {rec.roles.length > 0 && (
              <div className="gs-card">
                <h2>Who does what</h2>
                <p className="gs-note" data-testid="gs-summary">
                  {rec.summary}
                </p>
                <ul className="gs-rows" data-testid="gs-roles">
                  {rec.roles.map((r) => (
                    <li key={r.key} className="gs-row" data-testid={`gs-role-${r.key}`}>
                      <span className="gs-row-main">
                        <span className="gs-row-title">{r.title}</span>
                        <span className="gs-row-sub">{r.why}</span>
                      </span>
                      <span className="gs-who">
                        <ModelDot provider={r.provider === 'claude-api' ? 'claude' : r.provider} />
                        {r.who}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {Object.keys(rec.matrix).length > 0 && (
              <div className="gs-card">
                <h2>Use this split</h2>
                <p className="gs-note">
                  Each kind of task goes to the first AI in its order, and to the next one when that is busy or out of
                  usage.
                </p>
                <details className="gs-more">
                  <summary>See the order for each kind of task</summary>
                  <dl className="gs-matrix" data-testid="gs-matrix">
                    {(Object.entries(rec.matrix) as [TaskDomain, ModelRef[]][]).map(([d, ranking]) => (
                      <div key={d} className="gs-matrix-row">
                        <dt>{DOMAIN_NAMES[d]}</dt>
                        <dd>
                          {ranking
                            .map((r) =>
                              r.model ? `${PROVIDER_LABEL[r.provider]} (${r.model})` : PROVIDER_LABEL[r.provider],
                            )
                            .join(', then ')}
                        </dd>
                      </div>
                    ))}
                  </dl>
                </details>
                <div className="gs-apply">
                  {applied ? (
                    <>
                      <span className="gs-ok" role="status" data-testid="gs-applied">
                        <Icon name="check" size={14} />
                        Saved.
                      </span>
                      <button type="button" className="ghost small" onClick={() => void undo()} data-testid="gs-undo">
                        Undo
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        className="primary"
                        disabled={applying}
                        onClick={() => void apply()}
                        data-testid="gs-apply"
                      >
                        {applying ? 'Saving...' : 'Use this setup'}
                      </button>
                      <span className="gs-note">
                        {hadOrder
                          ? 'This replaces the model order you have now. You can undo it here.'
                          : 'You can undo it here, or press Start over to change it later.'}
                      </span>
                    </>
                  )}
                </div>
              </div>
            )}

            <div className="gs-foot">
              <button type="button" className="ghost" onClick={() => setStep(0)}>
                Back
              </button>
              <button type="button" className="primary" onClick={() => setStep(2)} data-testid="gs-next">
                Next: a safe first task
              </button>
            </div>
          </div>
        )}

        {step === 2 && (
          <div className="gs-body">
            <div className="gs-card" data-testid="gs-first">
              <div className="gs-card-head">
                <h2>Pick a safe first task</h2>
                {projects.length > 1 && taskIn && (
                  <Select
                    className="text-input"
                    value={String(taskIn.id)}
                    onChange={(e) => setTaskProject(e.target.value)}
                    aria-label="In which project"
                    data-testid="gs-first-project"
                  >
                    {projects.map((p) => (
                      <option key={p.id} value={String(p.id)}>
                        In {r.name(p.name)}
                      </option>
                    ))}
                  </Select>
                )}
              </div>
              <p className="gs-note">
                {taskIn
                  ? 'These only read: nothing in your project is changed. The words wait in the box until you press send.'
                  : 'An AI works in a folder of yours. Add the folder of something you are building, then pick what to try.'}
              </p>
              {taskIn ? (
                <ul className="gs-tasks">
                  {FIRST_TASKS.map((t) => (
                    <li key={t.key}>
                      <button
                        type="button"
                        onClick={() => {
                          finished();
                          onFirstTask(taskIn.id, t.words);
                        }}
                        data-testid={`gs-first-${t.key}`}
                      >
                        <Icon name={t.key === 'tour' ? 'eye' : 'search'} size={18} />
                        <span>
                          <strong>{t.title}</strong>
                          <span>{t.what}</span>
                        </span>
                        <Icon name="chevronRight" size={15} />
                      </button>
                    </li>
                  ))}
                  {rec.roles.length > 0 && new Set(rec.roles.map((x) => x.provider)).size > 1 && (
                    <li>
                      <button
                        type="button"
                        onClick={() => {
                          finished();
                          onHuddle(taskIn.id);
                        }}
                        data-testid="gs-first-huddle"
                      >
                        <Icon name="users" size={18} />
                        <span>
                          <strong>Ask two AIs the same question</strong>
                          <span>They talk it through until they agree on one answer.</span>
                        </span>
                        <Icon name="chevronRight" size={15} />
                      </button>
                    </li>
                  )}
                </ul>
              ) : (
                <button type="button" className="primary" onClick={onAddProject} data-testid="gs-add-project">
                  <Icon name="folder" size={14} />
                  Add a project folder
                </button>
              )}
            </div>

            {(rec.steps.length > 0 || rec.creditsTip) && (
              <div className="gs-card">
                <h2>Worth doing next</h2>
                <ul className="gs-rows" data-testid="gs-next-steps">
                  {rec.creditsTip && (
                    <li className="gs-row" data-testid="gs-step-credits">
                      <span className="gs-row-main">
                        <span className="gs-row-title">Claim your Claude API credits</span>
                        <span className="gs-row-sub">
                          Your plan includes {rec.creditsTip} in API credits. Add a key from the linked Console
                          organization so API chats and helpers use them.
                        </span>
                      </span>
                      <button
                        type="button"
                        className="secondary small"
                        onClick={() => onOpenSettingsAt('settings-connections')}
                      >
                        Add the key
                      </button>
                    </li>
                  )}
                  {rec.steps.map((s) => {
                    const st = stepStatus(s, creative, live);
                    return (
                      <li key={s.key} className="gs-row" data-testid={`gs-next-${s.key}`}>
                        <span className="gs-row-main">
                          <span className="gs-row-sub gs-row-text">{st.text}</span>
                          {st.connected.length > 0 && (
                            <span className="gs-badges">
                              {st.connected.map((c) => (
                                <span key={c.tool} className="gs-badge is-ok" data-testid={`gs-connected-${c.tool}`}>
                                  <Icon name="check" size={12} />
                                  {st.connected.length > 1 || s.key === 'create' ? `${c.name}: ${c.words}` : c.words}
                                </span>
                              ))}
                            </span>
                          )}
                        </span>
                        {!st.done && (
                          <button type="button" className="secondary small" onClick={() => go(s.target)}>
                            {s.action}
                          </button>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </div>
            )}

            <details className="gs-card gs-more" data-testid="gs-everything">
              <summary>Everything else you can set up</summary>
              <ul className="gs-rows">
                <li className="gs-row" data-testid="gs-phone">
                  <span className="gs-row-main">
                    <span className="gs-row-title">Your phone</span>
                    <span className="gs-row-sub">
                      Read chats, approve what they ask and write to them from your phone.
                    </span>
                  </span>
                  <button type="button" className="secondary small" onClick={() => onOpenSettingsAt('desktop-link')}>
                    Pair a phone
                  </button>
                </li>
                <li className="gs-row" data-testid="gs-vault">
                  <span className="gs-row-main">
                    <span className="gs-row-title">Your notes</span>
                    <span className="gs-row-sub">
                      Plain Markdown files you can edit in {config.appName} or in Obsidian (Open folder as vault).
                    </span>
                    {vaultRoot && <span className="gs-path mono">{r.text(vaultRoot)}</span>}
                  </span>
                  <button type="button" className="secondary small" onClick={() => onOpenPage('notes')}>
                    Open notes
                  </button>
                </li>
                <li className="gs-row" data-testid="gs-assets">
                  <span className="gs-row-main">
                    <span className="gs-row-title">Your art and 3D models</span>
                    <span className="gs-row-sub">
                      Images, sounds and .glb models in a project's assets folder show in Assets, and you can add a pack
                      as a .zip. Every chat can find them.
                    </span>
                  </span>
                  <button type="button" className="secondary small" onClick={() => onOpenPage('artwork')}>
                    Open Assets
                  </button>
                </li>
                <li className="gs-row" data-testid="gs-create">
                  <span className="gs-row-main">
                    <span className="gs-row-title">Creative services</span>
                    <span className="gs-row-sub">
                      Tripo3D, Meshy and ElevenLabs, with a spend cap and a yes from you before each job.
                    </span>
                  </span>
                  <button type="button" className="secondary small" onClick={() => onOpenPage('create')}>
                    Open Make
                  </button>
                </li>
                <li className="gs-row" data-testid="gs-tools">
                  <span className="gs-row-main">
                    <span className="gs-row-title">Tools and MCP servers</span>
                    <span className="gs-row-sub">
                      Roblox Studio, Blender, the browser extension and other tool servers.
                    </span>
                  </span>
                  <button type="button" className="secondary small" onClick={() => onOpenSettingsAt('mcp-servers')}>
                    Open Tools and MCP
                  </button>
                </li>
                <li className="gs-row" data-testid="gs-voice">
                  <span className="gs-row-main">
                    <span className="gs-row-title">Talk instead of typing</span>
                    <span className="gs-row-sub">
                      On supported computers, download the voice model once to dictate offline without a key. You can
                      also choose a speech server.
                    </span>
                  </span>
                  <button type="button" className="secondary small" onClick={() => onOpenSettingsAt('voice-settings')}>
                    Open Voice
                  </button>
                </li>
              </ul>
            </details>
            <div className="gs-foot">
              <button type="button" className="ghost" onClick={() => setStep(1)}>
                Back
              </button>
              <button type="button" className="primary" onClick={finish} data-testid="gs-done">
                Done
              </button>
            </div>
          </div>
        )}

        {step === 3 && (
          <div className="gs-body">
            <div className="gs-card">
              <h2>Let your AI set it up</h2>
              <p className="gs-note">
                Paste this into the AI you already use. It connects to {config.appName}&apos;s local tools, looks at
                what is set up (never your keys), and suggests a setup. Nothing changes until you press Approve in Needs
                you in {config.appName}.
              </p>
              <div className="gs-seg" role="radiogroup" aria-label="Which AI you use">
                {CLIENTS.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    role="radio"
                    aria-checked={client === c.id}
                    className={client === c.id ? 'selected' : ''}
                    onClick={() => setClient(c.id)}
                    data-testid={`gs-client-${c.id}`}
                  >
                    {c.label}
                  </button>
                ))}
              </div>
              <label className="visually-hidden" htmlFor="gs-prompt">
                Setup prompt
              </label>
              <textarea
                id="gs-prompt"
                className="gs-prompt mono"
                readOnly
                value={r.text(prompt)}
                rows={14}
                data-testid="gs-prompt"
              />
              <div className="gs-apply">
                <button type="button" className="primary" onClick={() => void copy()} data-testid="gs-copy">
                  <Icon name={copied ? 'check' : 'copy'} size={14} />
                  {copied ? 'Copied' : 'Copy prompt'}
                </button>
                <span className="gs-note">
                  Your AI never sees or asks for API keys. You type those into Settings yourself.
                </span>
              </div>
            </div>
            <div className="gs-foot">
              <button type="button" className="ghost" onClick={() => setStep(0)} data-testid="gs-manual">
                Set it up myself
              </button>
              <button type="button" className="primary" onClick={finish} data-testid="gs-done">
                Done
              </button>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}

function FoundRow({
  provider,
  name,
  ok,
  okText,
  missText = 'Not found',
}: {
  provider: string;
  name: string;
  ok: boolean | undefined;
  okText: string;
  missText?: string;
}) {
  return (
    <li className="gs-row" data-testid={`gs-found-${provider}`}>
      <span className="gs-row-main">
        <span className="gs-row-title">
          <ModelDot provider={provider} />
          {name}
        </span>
      </span>
      <span className={`gs-state${ok ? ' ok' : ''}`}>
        {ok === undefined ? 'Checking...' : ok ? okText || 'Ready' : missText}
      </span>
    </li>
  );
}

function ChipGroup<T extends string>({
  label,
  items,
  picked,
  onToggle,
  testPrefix,
}: {
  label: string;
  items: { id: T; label: string }[];
  picked: T[];
  onToggle(id: T): void;
  testPrefix: string;
}) {
  return (
    <div className="gs-chips" role="group" aria-label={label}>
      {items.map((it) => (
        <button
          key={it.id}
          type="button"
          className={`gs-chip${picked.includes(it.id) ? ' selected' : ''}`}
          aria-pressed={picked.includes(it.id)}
          onClick={() => onToggle(it.id)}
          data-testid={`${testPrefix}-${it.id}`}
        >
          {picked.includes(it.id) && <Icon name="check" size={12} />}
          {it.label}
        </button>
      ))}
    </div>
  );
}

function CreditsTip({ amount, plan, onAddKey }: { amount: string; plan: ClaudePlan; onAddKey(): void }) {
  return (
    <div className="gs-tip" data-testid="gs-credits-tip">
      <Icon name="info" size={15} />
      <div>
        <p>
          <strong>Your plan includes Claude API credits: {amount}.</strong> They don&apos;t touch your chat or Claude
          Code limits.
        </p>
        <ol>
          <li>
            On claude.ai, open{' '}
            <a href="https://claude.ai/settings/billing" target="_blank" rel="noreferrer">
              {plan === 'team' ? 'Organization settings, Billing' : 'Settings, Billing'}
            </a>
            , and under API credits choose Link organization. You can claim after 7 days on the plan, and no card is
            needed.
          </li>
          <li>
            Make an API key in that Console organization and add it here. API chats and helpers then use the credits.
          </li>
        </ol>
        <p className="gs-note">
          The credits cover the Claude API, not Claude Code itself. Unused credits end with each billing cycle.
        </p>
        <button type="button" className="secondary small" onClick={onAddKey} data-testid="gs-credits-add-key">
          Add the key
        </button>
      </div>
    </div>
  );
}

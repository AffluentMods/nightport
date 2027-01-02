import { useCallback, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import type { AiProblem, AiReady, SignInAi, SignInStatus } from '../../electron/shared/sign-in';
import { SIGN_IN_NAMES } from '../../electron/shared/sign-in';
import type {
  ChatPermissionMode,
  FirstStartAi,
  FirstStartFailure,
  FirstStartState,
  FirstStartStep,
  ProviderId,
} from '../../electron/shared/types';
import { api, unwrap } from '../api';
import { aiPermissionSpec, modeForNewChats } from '../components/chat20/aiPermissions';
import { FreeAiProblemPart, FreeAiProgress, FreeAiSizes, FreeAiWhatComes } from '../freeai/FreeAiParts';
import { useFreeAi } from '../freeai/useFreeAi';
import { inGb } from '../freeai/words';
import { InstallSteps } from '../components/InstallSteps';
import { useRedactor } from '../recording';
import type { ProfilesStoreValue } from '../public-ui/profilesStore';
import {
  BrandMark,
  Button,
  Card,
  ChoiceCard,
  Dialog,
  Field,
  Fold,
  Icon,
  ModelIcon,
  Notice,
  Row,
  Tag,
  TextInput,
} from '../ui';
import { AddKeyDialog } from './AddKeyDialog';
import { FirstStartArt, type FirstStartMood } from './FirstStartArt';
import { PracticeFlow } from './PracticeFlow';
import './first-start.css';

const AI_PAYS: Record<SignInAi, string> = {
  claude: 'Uses the Claude subscription you pay for',
  codex: 'Uses the ChatGPT subscription you pay for',
  gemini: 'Uses your Google account',
};

const STEP_INDEX: Record<FirstStartStep, number> = {
  welcome: 0,
  practice: 0,
  ai: 1,
  signing: 1,
  download: 1,
  failed: 1,
  signin: 1,
  safety: 2,
  ready: 2,
};

const STEP_LABEL: Record<FirstStartStep, string> = {
  welcome: 'Welcome',
  practice: 'Practice',
  ai: 'Step 1 of 2',
  signing: 'Step 1 of 2',
  download: 'Step 1 of 2',
  failed: 'Step 1 of 2',
  signin: 'Step 1 of 2',
  safety: 'Step 2 of 2',
  ready: 'All done',
};

const MOOD_FOR: Record<FirstStartStep, FirstStartMood> = {
  welcome: 'welcome',
  practice: 'welcome',
  ai: 'ai',
  signing: 'ai',
  download: 'ai',
  failed: 'ai',
  signin: 'ai',
  safety: 'ready',
  ready: 'ready',
};

function providerForAi(ai: FirstStartAi | undefined): ProviderId {
  if (ai === 'claude' || ai === 'codex' || ai === 'gemini') return ai;
  if (ai === 'free') return 'ollama';
  return 'api';
}

function labelForAi(ai: FirstStartAi | undefined, ownerName?: string | null): string {
  if (ai === 'claude' || ai === 'codex' || ai === 'gemini') return SIGN_IN_NAMES[ai];
  if (ai === 'free') return 'Your private AI';
  return ownerName || 'Your AI';
}

function toFailure(p: AiProblem): FirstStartFailure {
  return { title: p.title, text: p.text, button: p.button, step: p.step, cause: p.cause };
}

export interface FirstStartCompleteAction {
  kind: 'home' | 'goal' | 'pick-folder' | 'new-project' | 'ask-questions' | 'phone';
  provider: ProviderId;
  mode: ChatPermissionMode;
  profileId?: string;
  projectId?: number;
  goal?: string;
  /** True only when the AI actually answered a real hello check. */
  verified: boolean;
  /** Plain display name of the AI connected. */
  aiLabel: string;
}

export interface FirstStartFlowProps {
  /** Initial persisted state loaded from Store (or synthetic state when opened from Settings / Home). */
  initialState: FirstStartState;
  /** True when opened on top of the app from Settings/Home/TroubleCard ("Connect an AI") instead of fresh install. */
  overlay?: boolean;
  /**
   * True when opened from Settings to connect an AI only: stops right after the real hello on d-signin
   * with a Done button instead of asking safety/ready steps that Settings would discard.
   */
  connectOnly?: boolean;
  store: ProfilesStoreValue;
  /** User skipped setup ("Skip setup", "Look around meanwhile", "Not now", or Esc in overlay mode). */
  onSkip(): void;
  /** User finished setup (d-ready action, Done in connectOnly mode, or Go to Home). */
  onFinish(action: FirstStartCompleteAction): void;
}

/** Roving keyboard arrow handler for real ARIA radiogroups. */
function handleRadioKeys(
  e: KeyboardEvent<HTMLButtonElement>,
  index: number,
  count: number,
  selectAt: (nextIdx: number) => void,
  refs: readonly (HTMLButtonElement | null)[],
): void {
  let next: number | null = null;
  if (e.key === 'ArrowDown' || e.key === 'ArrowRight') next = (index + 1) % count;
  else if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') next = (index - 1 + count) % count;
  else if (e.key === 'Home') next = 0;
  else if (e.key === 'End') next = count - 1;
  if (next === null) return;
  e.preventDefault();
  selectAt(next);
  refs[next]?.focus();
}

export function FirstStartFlow({
  initialState,
  overlay = false,
  connectOnly = false,
  store,
  onSkip,
  onFinish,
}: FirstStartFlowProps) {
  const r = useRedactor();
  const newProjNameId = useId();
  const [state, setState] = useState<FirstStartState>(initialState);
  const [readyMap, setReadyMap] = useState<Record<SignInAi, AiReady> | null>(null);
  const [signInStatus, setSignInStatus] = useState<SignInStatus | null>(null);
  const [codeInput, setCodeInput] = useState('');
  const [codeError, setCodeError] = useState<string | null>(null);
  const [copiedLink, setCopiedLink] = useState(false);
  const [helloRunning, setHelloRunning] = useState(false);
  const [helloNonce, setHelloNonce] = useState(0);
  const [keyDialogOpen, setKeyDialogOpen] = useState(false);
  const [keyOwner, setKeyOwner] = useState<string | null>(null);
  const [pickedFreeSize, setPickedFreeSize] = useState<'small' | 'large'>('small');
  const [busy, setBusy] = useState(false);
  /** I said it is installed, and it still isn't there. */
  const [notThereYet, setNotThereYet] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [newProjectOpen, setNewProjectOpen] = useState(false);
  const [newProjectName, setNewProjectName] = useState('');
  const [newProjectPlace, setNewProjectPlace] = useState<string | null>(null);
  const [newProjectBusy, setNewProjectBusy] = useState(false);
  const [newProjectError, setNewProjectError] = useState<string | null>(null);
  const helloStartedFor = useRef<string | null>(null);
  const stepRef = useRef<HTMLElement>(null);
  const aiRadioRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const safetyRadioRefs = useRef<(HTMLButtonElement | null)[]>([]);

  useEffect(() => {
    if (state.step === 'practice' || keyDialogOpen || newProjectOpen) return;
    stepRef.current?.focus();
  }, [state.step, keyDialogOpen, newProjectOpen]);

  useEffect(() => {
    if (!newProjectOpen) return;
    void unwrap(api.projects.place())
      .then(setNewProjectPlace)
      .catch(() => undefined);
  }, [newProjectOpen]);

  const patch = useCallback(
    (next: Partial<FirstStartState>) => {
      setState((cur) => {
        const merged: FirstStartState = { ...cur, ...next };
        if (next.failure === null) delete merged.failure;
        if (next.helloAnswer === null || (next.helloAnswer === undefined && 'helloAnswer' in next))
          delete merged.helloAnswer;
        if (next.helloUntested === undefined && 'helloUntested' in next) delete merged.helloUntested;
        if (!overlay) {
          void api.firstStart.save(next).catch(() => undefined);
        }
        return merged;
      });
    },
    [overlay],
  );

  // Escape closes overlay mode (when opened from Settings / TroubleCard / Home).
  useEffect(() => {
    if (!overlay || keyDialogOpen || newProjectOpen) return;
    const onKey = (e: KeyboardEvent | globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onSkip();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [overlay, keyDialogOpen, newProjectOpen, onSkip]);

  const freeAi = useFreeAi();

  // Look up which subscription AIs are installed/signed in when entering d-ai.
  const refreshReady = useCallback((again = false) => {
    void unwrap(api.aiSignIn.ready(again ? { again: true } : undefined))
      .then((map) => {
        setReadyMap(map);
        setState((cur) => {
          if (cur.ai) return cur;
          const firstReady = (['claude', 'codex', 'gemini'] as const).find((a) => map[a] === 'ready');
          return { ...cur, ai: firstReady ?? 'claude' };
        });
      })
      .catch(() => {
        setReadyMap({ claude: 'missing', codex: 'missing', gemini: 'missing' });
      });
  }, []);

  useEffect(() => {
    if (state.step === 'ai' || state.step === 'welcome') refreshReady(false);
  }, [state.step, refreshReady]);

  // Subscribe to live sign-in status changes while on d-signing (and re-sync on mount if reopened mid-sign-in).
  const activeSignInAi: SignInAi | null =
    state.ai === 'claude' || state.ai === 'codex' || state.ai === 'gemini' ? state.ai : null;

  useEffect(() => {
    if (state.step !== 'signing' || !activeSignInAi) return;
    let alive = true;
    const apply = (s: SignInStatus) => {
      if (!alive || s.ai !== activeSignInAi) return;
      setSignInStatus(s);
      if (s.state === 'done') {
        helloStartedFor.current = null;
        patch({ step: 'signin', alreadySignedIn: s.already, failure: null, helloAnswer: null, helloUntested: false });
      } else if (s.state === 'failed' && s.problem) {
        patch({ step: 'failed', failure: toFailure(s.problem) });
      } else if (s.state === 'cancelled') {
        patch({ step: 'ai', failure: null });
      }
    };
    const off = api.aiSignIn.onChanged(apply);
    void unwrap(api.aiSignIn.status({ ai: activeSignInAi }))
      .then((s) => {
        if (!alive) return;
        if (s.state === 'idle') {
          // App was closed and reopened on d-signing: start waiting cleanly again.
          void unwrap(api.aiSignIn.start({ ai: activeSignInAi }))
            .then(apply)
            .catch((e: unknown) => {
              if (!alive) return;
              patch({
                step: 'failed',
                failure: {
                  title: `Could not sign in to ${SIGN_IN_NAMES[activeSignInAi]}`,
                  text: e instanceof Error ? e.message : String(e),
                  button: 'Try again',
                  step: 'sign-in-again',
                },
              });
            });
        } else {
          apply(s);
        }
      })
      .catch(() => undefined);
    return () => {
      alive = false;
      off();
    };
  }, [state.step, activeSignInAi, patch]);

  // Calm elapsed timer on d-signing (visual only; not inside aria-live so screen readers stay quiet).
  useEffect(() => {
    if (state.step !== 'signing' || !signInStatus?.since) {
      setElapsedSec(0);
      return;
    }
    const tick = () => setElapsedSec(Math.max(0, Math.floor((Date.now() - signInStatus.since!) / 1000)));
    tick();
    const t = setInterval(tick, 1000);
    return () => clearInterval(t);
  }, [state.step, signInStatus?.since]);

  // Watch free AI download progress when on d-download. When ready, go to d-signin to ask a REAL hello (never made up).
  const freeInstalled = Boolean(freeAi.status?.choices.some((c) => c.installed));
  useEffect(() => {
    if (state.step !== 'download' || !freeAi.status) return;
    if (freeAi.status.state === 'ready' && freeInstalled) {
      helloStartedFor.current = null;
      patch({
        step: 'signin',
        ai: 'free',
        helloAnswer: null,
        helloUntested: false,
        alreadySignedIn: false,
        failure: null,
      });
    } else if (freeAi.status.state === 'failed' && freeAi.status.problem) {
      patch({
        step: 'failed',
        ai: 'free',
        failure: {
          title: freeAi.status.problem.title,
          text: freeAi.status.problem.text,
          button: freeAi.status.problem.button,
          step: 'free-ai',
          cause: freeAi.status.problem.code,
        },
      });
    }
  }, [state.step, freeAi.status, freeInstalled, patch]);

  // Ask the chosen AI a REAL hello on d-signin (subscription, free local AI, or tested API key).
  // Never fabricates an answer: empty answers and errors fail cleanly without showing "is ready".
  useEffect(() => {
    if (state.step !== 'signin') {
      helloStartedFor.current = null;
      setHelloRunning(false);
      return;
    }
    if (state.helloUntested) {
      setHelloRunning(false);
      return;
    }
    if (state.helloAnswer && state.helloAnswer.trim()) {
      setHelloRunning(false);
      return;
    }
    const key = `${state.ai ?? ''}:${state.profileId ?? ''}:${helloNonce}`;
    if (!state.ai || helloStartedFor.current === key) return;
    helloStartedFor.current = key;

    const input =
      state.ai === 'free'
        ? ({ freeAi: true } as const)
        : state.ai === 'key' && state.profileId
          ? { profile: state.profileId }
          : activeSignInAi
            ? { ai: activeSignInAi }
            : null;
    if (!input) {
      setHelloRunning(false);
      return;
    }

    let alive = true;
    setHelloRunning(true);
    void unwrap(api.aiSignIn.hello(input))
      .then((res) => {
        if (!alive) return;
        setHelloRunning(false);
        if (res.ok && res.answer.trim()) {
          patch({ helloAnswer: res.answer.trim(), helloUntested: false, failure: null });
        } else if (!res.ok) {
          patch({ step: 'failed', helloAnswer: null, failure: toFailure(res.problem) });
        } else {
          patch({
            step: 'failed',
            helloAnswer: null,
            failure: {
              title: `${labelForAi(state.ai, keyOwner)} did not answer`,
              text: 'Nothing came back. Check that it is running, then try again.',
              button: 'Try again',
              step: 'try-again',
            },
          });
        }
      })
      .catch((e: unknown) => {
        if (!alive) return;
        setHelloRunning(false);
        patch({
          step: 'failed',
          helloAnswer: null,
          failure: {
            title: `${labelForAi(state.ai, keyOwner)} did not answer`,
            text: e instanceof Error ? e.message : String(e),
            button: 'Try again',
            step: 'try-again',
          },
        });
      });
    return () => {
      alive = false;
    };
  }, [
    state.step,
    state.ai,
    state.profileId,
    state.helloAnswer,
    state.helloUntested,
    helloNonce,
    activeSignInAi,
    keyOwner,
    patch,
  ]);

  // When entering d-safety, pick the honest suggested mode for the chosen AI if none chosen yet.
  const safetySpec = useMemo(() => aiPermissionSpec(providerForAi(state.ai)), [state.ai]);
  const chosenMode: ChatPermissionMode = useMemo(() => {
    if (state.mode && safetySpec.options.some((o) => o.mode === state.mode)) return state.mode;
    return safetySpec.options[0]?.mode ?? 'default';
  }, [state.mode, safetySpec]);

  const startAiSelection = async () => {
    const selected: FirstStartAi = state.ai ?? 'claude';
    if (busy) return;
    if (selected === 'free') {
      if (freeInstalled) {
        helloStartedFor.current = null;
        patch({
          step: 'signin',
          ai: 'free',
          helloAnswer: null,
          helloUntested: false,
          failure: null,
        });
      } else {
        patch({ step: 'download', ai: 'free', failure: null });
      }
      return;
    }
    if (selected === 'key') {
      setKeyDialogOpen(true);
      return;
    }
    setBusy(true);
    try {
      const readiness = readyMap?.[selected];
      if (readiness === 'ready') {
        helloStartedFor.current = null;
        patch({
          step: 'signin',
          ai: selected,
          alreadySignedIn: true,
          helloAnswer: null,
          helloUntested: false,
          failure: null,
        });
        return;
      }
      const st = await unwrap(api.aiSignIn.start({ ai: selected }));
      setSignInStatus(st);
      if (st.state === 'done') {
        helloStartedFor.current = null;
        patch({
          step: 'signin',
          ai: selected,
          alreadySignedIn: st.already,
          helloAnswer: null,
          helloUntested: false,
          failure: null,
        });
      } else if (st.state === 'failed' && st.problem) {
        patch({ step: 'failed', ai: selected, failure: toFailure(st.problem) });
      } else {
        patch({ step: 'signing', ai: selected, failure: null });
      }
    } catch (e) {
      patch({
        step: 'failed',
        ai: selected,
        failure: {
          title: `Could not connect to ${SIGN_IN_NAMES[selected]}`,
          text: e instanceof Error ? e.message : String(e),
          button: 'Try again',
          step: 'sign-in-again',
        },
      });
    } finally {
      setBusy(false);
    }
  };

  const needsProgram = state.failure?.step === 'get-program' || state.failure?.step === 'update-program';
  useEffect(() => setNotThereYet(false), [state.step, state.ai]);

  const handleFailureAction = async (checkProgram = false) => {
    const f = state.failure;
    if (!f) {
      patch({ step: 'ai', failure: null });
      return;
    }
    if (f.step === 'other-ai') {
      patch({ step: 'ai', failure: null });
      return;
    }
    if (f.step === 'free-ai') {
      if (state.ai === 'free' && freeAi.status?.state === 'failed') {
        freeAi.act.resume();
      }
      patch({ step: 'download', ai: 'free', failure: null });
      return;
    }
    if (f.step === 'check-key') {
      patch({ step: 'ai', failure: null });
      setKeyDialogOpen(true);
      return;
    }
    if (needsProgram && !checkProgram && activeSignInAi) {
      await api.aiSignIn.openPage({ ai: activeSignInAi }).catch(() => undefined);
      return;
    }
    if (f.step === 'try-again') {
      helloStartedFor.current = null;
      setHelloNonce((n) => n + 1);
      patch({ step: 'signin', helloAnswer: null, helloUntested: false, failure: null });
      return;
    }
    // sign-in / sign-in-again
    if (activeSignInAi) {
      setBusy(true);
      setNotThereYet(false);
      try {
        // After an install, somebody who is signed in already needs no browser.
        const st = await unwrap(api.aiSignIn.start({ ai: activeSignInAi, again: !checkProgram }));
        setSignInStatus(st);
        if (st.state === 'done') {
          helloStartedFor.current = null;
          patch({
            step: 'signin',
            ai: activeSignInAi,
            alreadySignedIn: st.already,
            helloAnswer: null,
            helloUntested: false,
            failure: null,
          });
        } else if (st.state === 'failed' && st.problem) {
          setNotThereYet(checkProgram && st.problem.step === f.step);
          patch({ step: 'failed', failure: toFailure(st.problem) });
        } else {
          patch({ step: 'signing', failure: null });
        }
      } catch (e) {
        patch({
          step: 'failed',
          failure: {
            title: `Could not open ${SIGN_IN_NAMES[activeSignInAi]} sign-in`,
            text: e instanceof Error ? e.message : String(e),
            button: 'Try again',
            step: 'sign-in-again',
          },
        });
      } finally {
        setBusy(false);
      }
      return;
    }
    patch({ step: 'ai', failure: null });
  };

  const skipOut = () => {
    if (!overlay) {
      void api.firstStart.save({ done: true }).catch(() => undefined);
    }
    onSkip();
  };

  const completeWith = async (kind: FirstStartCompleteAction['kind'], projectId?: number) => {
    const provider = providerForAi(state.ai);
    const mode = modeForNewChats(safetySpec, chosenMode);
    const verified = Boolean(state.helloAnswer && state.helloAnswer.trim());
    const aiLabel = labelForAi(state.ai, keyOwner);
    if (!overlay) {
      await api.firstStart.save({ done: true, mode }).catch(() => undefined);
      window.dispatchEvent(new Event('nightport:first-start-done'));
    }
    onFinish({
      kind,
      provider,
      mode,
      verified,
      aiLabel,
      ...(projectId !== undefined ? { projectId } : {}),
      ...(state.profileId ? { profileId: state.profileId } : {}),
      ...(state.goal ? { goal: state.goal } : {}),
    });
  };

  const createNewProjectAndStart = async () => {
    const clean = newProjectName.trim();
    if (!clean || newProjectBusy) return;
    setNewProjectBusy(true);
    setNewProjectError(null);
    try {
      const created = await unwrap(api.projects.create({ name: clean }));
      setNewProjectOpen(false);
      setNewProjectName('');
      await completeWith('new-project', created.id);
    } catch (e) {
      setNewProjectError(e instanceof Error ? e.message : String(e));
    } finally {
      setNewProjectBusy(false);
    }
  };

  const sendCode = async () => {
    if (!activeSignInAi || !codeInput.trim() || busy) return;
    setBusy(true);
    setCodeError(null);
    const value = codeInput.trim();
    setCodeInput('');
    try {
      const st = await unwrap(api.aiSignIn.giveCode({ ai: activeSignInAi, code: value }));
      setSignInStatus(st);
      if (st.state === 'failed' && st.problem) {
        patch({ step: 'failed', failure: toFailure(st.problem) });
      }
    } catch (e) {
      setCodeError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  // Practice takes over the full window with its own 3-pane workspace (d-practice).
  if (state.step === 'practice') {
    return (
      <div className="fs-root" data-testid="first-start">
        <div data-testid="first-run-onboarding" className="fs-root-inner">
          <PracticeFlow
            duringFirstStart={true}
            initialStage={state.practiceStage ?? 0}
            onStageChange={(practiceStage) => patch({ practiceStage })}
            onDone={() => patch({ step: 'ai', practiceStage: 0 })}
            onSkip={() => patch({ step: 'ai', practiceStage: 0 })}
          />
        </div>
      </div>
    );
  }

  const smallFree = freeAi.status?.choices.find((c) => c.size === 'small');
  const freeDownloadLabel = smallFree ? `${inGb(smallFree.download)} download` : 'About 6 GB download';
  const stepNum = STEP_INDEX[state.step];
  const stepLabel = connectOnly ? 'Connect an AI' : STEP_LABEL[state.step];
  const verifiedAnswer = state.helloAnswer?.trim() || '';
  const aiChoices: readonly FirstStartAi[] = ['claude', 'codex', 'gemini', 'free'];
  const selectedAi: FirstStartAi = state.ai && aiChoices.includes(state.ai) ? state.ai : 'claude';

  return (
    <div className="fs-root" data-testid="first-start">
      <div className="fs-shell" data-testid="first-run-onboarding">
        <header className="fs-topbar">
          <div className="fs-brand">
            <BrandMark />
            <span>Nightport</span>
          </div>
          <span className="fs-topbar-spacer" />
          <Button kind="quiet" size="sm" onClick={skipOut} testId="onboard-skip-btn">
            {overlay ? 'Close' : 'Skip setup'}
          </Button>
        </header>

        <div className="fs-split">
          <main ref={stepRef} tabIndex={-1} className="fs-say" data-testid={`first-start-${state.step}`}>
            <div className="fs-prog">
              {state.step !== 'welcome' && !connectOnly && (
                <div className="fs-prog-bars" aria-hidden="true">
                  <span className={stepNum >= 1 ? 'is-on' : ''} />
                  <span className={stepNum >= 2 ? 'is-on' : ''} />
                </div>
              )}
              <span className="fs-muted">{stepLabel}</span>
            </div>

            {/* ---------- d-welcome ---------- */}
            {state.step === 'welcome' && (
              <>
                <h1 className="fs-h1-hero">Hello. Let's do one thing together.</h1>
                <p className="fs-lead">
                  Nightport lets AIs work on your files, on your own computer. You see what they want to do, and you say
                  yes or no.
                </p>
                <div className="fs-stack">
                  <ChoiceCard
                    icon="play"
                    title="Show me, it takes a minute"
                    subtitle="Made-up files. No account, nothing can go wrong"
                    selected
                    chevron
                    onClick={() => patch({ step: 'practice', practiceStage: 0 })}
                    testId="welcome-practice"
                  />
                  <ChoiceCard
                    icon="settings"
                    title="Set it up now"
                    subtitle="I have used AI tools before"
                    chevron
                    onClick={() => patch({ step: 'ai' })}
                    testId="welcome-setup"
                  />
                </div>
                <div className="fs-grow" />
                <p className="fs-footnote">
                  Your chats are kept on this computer. What an AI reads goes to that AI, and to nobody else.
                </p>
              </>
            )}

            {/* ---------- d-ai ---------- */}
            {state.step === 'ai' && (
              <>
                <h1>Which AI would you like to use?</h1>
                <p className="fs-sub">
                  One is enough, and you can change it later. We looked on this computer for you.
                </p>

                <div className="fs-stack fs-stack-tight" role="radiogroup" aria-label="Choose an AI">
                  {(['claude', 'codex', 'gemini'] as const).map((ai, idx) => {
                    const status = readyMap?.[ai];
                    const isReady = status === 'ready';
                    const isSelected = selectedAi === ai;
                    return (
                      <ChoiceCard
                        key={ai}
                        role="radio"
                        tabIndex={isSelected ? 0 : -1}
                        buttonRef={(el) => {
                          aiRadioRefs.current[idx] = el;
                        }}
                        onKeyDown={(e) =>
                          handleRadioKeys(
                            e,
                            idx,
                            aiChoices.length,
                            (nextIdx) => patch({ ai: aiChoices[nextIdx]!, failure: null }),
                            aiRadioRefs.current,
                          )
                        }
                        leading={<ModelIcon provider={ai} size={24} />}
                        title={SIGN_IN_NAMES[ai]}
                        subtitle={AI_PAYS[ai]}
                        selected={isSelected}
                        trailing={
                          isReady ? (
                            <Tag tone="ok" testId={`ai-tag-${ai}`}>
                              Ready on this computer
                            </Tag>
                          ) : (
                            <Tag tone="neutral" testId={`ai-tag-${ai}`}>
                              Sign in
                            </Tag>
                          )
                        }
                        onClick={() => patch({ ai, failure: null })}
                        testId={`pick-ai-${ai}`}
                      />
                    );
                  })}

                  <ChoiceCard
                    role="radio"
                    tabIndex={selectedAi === 'free' ? 0 : -1}
                    buttonRef={(el) => {
                      aiRadioRefs.current[3] = el;
                    }}
                    onKeyDown={(e) =>
                      handleRadioKeys(
                        e,
                        3,
                        aiChoices.length,
                        (nextIdx) => patch({ ai: aiChoices[nextIdx]!, failure: null }),
                        aiRadioRefs.current,
                      )
                    }
                    leading={<ModelIcon provider="ollama" size={24} />}
                    title="I have none of these"
                    subtitle={`Begin free and private, on this computer. Good for questions and writing. It can not change files. ${freeDownloadLabel}`}
                    selected={selectedAi === 'free'}
                    trailing={
                      freeInstalled ? (
                        <Tag tone="ok" testId="ai-tag-free">
                          Ready on this computer
                        </Tag>
                      ) : (
                        <Tag tone="brand" testId="ai-tag-free">
                          Free
                        </Tag>
                      )
                    }
                    onClick={() => patch({ ai: 'free', failure: null })}
                    testId="pick-ai-free"
                  />
                </div>

                <div className="fs-fold-wrap">
                  <Fold summary="I pay for AI by the message" testId="ai-key-fold">
                    <p className="fs-muted" style={{ marginBottom: 10 }}>
                      Then you have an API key, a kind of password from the AI company.
                    </p>
                    <Button
                      kind="plain"
                      size="sm"
                      icon="plug"
                      onClick={() => setKeyDialogOpen(true)}
                      testId="use-my-key-btn"
                    >
                      Use my key
                    </Button>
                  </Fold>
                </div>

                <div className="fs-grow" />
                <div className="fs-footer">
                  {!overlay ? (
                    <Button kind="quiet" size="lg" onClick={() => patch({ step: 'welcome' })} testId="fs-back">
                      Back
                    </Button>
                  ) : (
                    <span />
                  )}
                  <Button
                    kind="main"
                    size="lg"
                    disabled={busy}
                    onClick={() => void startAiSelection()}
                    testId="fs-next"
                  >
                    {busy ? 'Opening...' : 'Next'}
                  </Button>
                </div>
              </>
            )}

            {/* ---------- d-signing ---------- */}
            {state.step === 'signing' && activeSignInAi && (
              <>
                <h1>Sign in to {SIGN_IN_NAMES[activeSignInAi]}</h1>
                <p className="fs-sub">
                  Your browser opened the sign-in page. Finish there, then come back. This page goes on by itself.
                </p>

                <Card padded className="fs-wait-card" testId="signing-wait-card">
                  <span className="fs-spinner" aria-hidden="true" />
                  <div className="fs-wait-text">
                    <strong>Waiting for your browser</strong>
                    <span className="fs-muted">
                      Your password is never typed here
                      {elapsedSec >= 5 ? ` (${elapsedSec}s so far)` : ''}
                    </span>
                  </div>
                </Card>

                {signInStatus?.wantsCode && (
                  <Card padded className="fs-code-card" testId="signing-code-card">
                    <label htmlFor="fs-signin-code" className="fs-code-label">
                      The page shows a code. Paste it here
                    </label>
                    <div className="fs-code-row">
                      <TextInput
                        id="fs-signin-code"
                        autoFocus
                        autoComplete="off"
                        value={codeInput}
                        onChange={(e) => {
                          setCodeInput(e.target.value);
                          setCodeError(null);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' && codeInput.trim()) {
                            e.preventDefault();
                            void sendCode();
                          }
                        }}
                        placeholder="Paste code"
                        testId="signing-code-input"
                      />
                      <Button
                        kind="main"
                        size="sm"
                        disabled={busy || !codeInput.trim()}
                        onClick={() => void sendCode()}
                        testId="signing-code-send"
                      >
                        Send code
                      </Button>
                    </div>
                    {codeError && (
                      <p className="fs-error-line" role="alert">
                        {codeError}
                      </p>
                    )}
                  </Card>
                )}

                <div className="fs-fold-wrap">
                  <Fold summary="Nothing opened?" testId="signing-nothing-opened">
                    <div className="fs-btn-row">
                      <Button
                        kind="plain"
                        size="sm"
                        onClick={() => void api.aiSignIn.openAgain({ ai: activeSignInAi }).catch(() => undefined)}
                        testId="signing-open-again"
                      >
                        Open the browser again
                      </Button>
                      {signInStatus?.hasLink && (
                        <Button
                          kind="plain"
                          size="sm"
                          onClick={() =>
                            void unwrap(api.aiSignIn.copyLink({ ai: activeSignInAi }))
                              .then(() => {
                                setCopiedLink(true);
                                setTimeout(() => setCopiedLink(false), 2000);
                              })
                              .catch(() => undefined)
                          }
                          testId="signing-copy-link"
                        >
                          {copiedLink ? 'Link copied' : 'Copy the link'}
                        </Button>
                      )}
                      <Button
                        kind="plain"
                        size="sm"
                        onClick={() => void api.aiSignIn.check({ ai: activeSignInAi }).catch(() => undefined)}
                        testId="signing-check"
                      >
                        I am signed in
                      </Button>
                    </div>
                  </Fold>

                  <Fold summary="I have no account there" testId="signing-no-account">
                    <p className="fs-muted" style={{ marginBottom: 10 }}>
                      You can make one on that page, or go back and begin with the free one.
                    </p>
                    <Button
                      kind="plain"
                      size="sm"
                      onClick={() => patch({ step: 'download', ai: 'free', failure: null })}
                      testId="signing-use-free"
                    >
                      Begin with the free AI
                    </Button>
                  </Fold>
                </div>

                <div style={{ marginTop: 12 }}>
                  <Button
                    kind="quiet"
                    size="sm"
                    onClick={() =>
                      void api.aiSignIn
                        .cancel({ ai: activeSignInAi })
                        .catch(() => undefined)
                        .finally(() => patch({ step: 'ai', failure: null }))
                    }
                    testId="signing-cancel"
                  >
                    Cancel sign-in
                  </Button>
                </div>

                <div className="fs-grow" />
                <div className="fs-footer">
                  <Button kind="quiet" size="lg" onClick={() => patch({ step: 'ai' })} testId="fs-back">
                    Back
                  </Button>
                  <Button kind="plain" size="lg" onClick={skipOut} testId="signing-look-around">
                    Look around meanwhile
                  </Button>
                </div>
              </>
            )}

            {/* ---------- d-download (Free AI, task 188 parts) ---------- */}
            {state.step === 'download' && (
              <>
                <h1>Getting your private AI</h1>
                <p className="fs-sub">It is saved on this computer. After this it works with no internet.</p>

                {!freeAi.status ? (
                  <Card padded className="fs-wait-card">
                    <span className="fs-spinner" aria-hidden="true" />
                    <span>Checking free space on this computer...</span>
                  </Card>
                ) : freeAi.status.state === 'working' ||
                  freeAi.status.state === 'paused' ||
                  freeAi.status.state === 'waiting' ||
                  freeAi.status.state === 'byHand' ||
                  freeAi.status.state === 'removing' ? (
                  <FreeAiProgress status={freeAi.status} busy={freeAi.busy} act={freeAi.act} />
                ) : freeAi.status.state === 'failed' && freeAi.status.problem ? (
                  <FreeAiProblemPart status={freeAi.status} busy={freeAi.busy} act={freeAi.act} />
                ) : (
                  <div className="fs-stack">
                    <FreeAiSizes status={freeAi.status} value={pickedFreeSize} onChange={setPickedFreeSize} />
                    <FreeAiWhatComes status={freeAi.status} size={pickedFreeSize} />
                    <div className="fs-btn-row">
                      <Button
                        kind="main"
                        size="lg"
                        disabled={freeAi.busy}
                        onClick={() => freeAi.act.get(pickedFreeSize)}
                        testId="freeai-start-download"
                      >
                        Download free AI
                      </Button>
                    </div>
                  </div>
                )}

                {freeAi.error && (
                  <p className="fs-error-line" role="alert">
                    {freeAi.error}
                  </p>
                )}

                <div className="fs-grow" />
                <div className="fs-footer">
                  <Button kind="quiet" size="lg" onClick={() => patch({ step: 'ai' })} testId="fs-back">
                    Back
                  </Button>
                  <Button kind="plain" size="lg" onClick={skipOut} testId="download-look-around">
                    Look around meanwhile
                  </Button>
                </div>
              </>
            )}

            {/* ---------- d-failed ---------- */}
            {state.step === 'failed' && (
              <>
                <h1 data-testid="failed-title">{state.failure?.title || 'It did not work'}</h1>
                <p className="fs-sub" role="alert" data-testid="failed-text">
                  {state.failure?.text || 'Something went wrong. Nothing was changed.'}
                </p>

                {needsProgram && activeSignInAi && (
                  <InstallSteps ai={activeSignInAi} update={state.failure?.step === 'update-program'} />
                )}
                {notThereYet && (
                  <p className="fs-sub" role="status" data-testid="failed-not-there">
                    Not there yet. Wait until the installer says it is done, then check again.
                  </p>
                )}

                <div className="fs-btn-row" style={{ marginTop: 6 }}>
                  {needsProgram && (
                    <Button
                      kind="main"
                      size="lg"
                      disabled={busy}
                      onClick={() => void handleFailureAction(true)}
                      testId="failed-check-again"
                    >
                      {busy
                        ? 'Checking'
                        : state.failure?.step === 'update-program'
                          ? 'I updated it, check again'
                          : 'I installed it, check again'}
                    </Button>
                  )}
                  <Button
                    kind={needsProgram ? 'plain' : 'main'}
                    size="lg"
                    disabled={busy}
                    onClick={() => void handleFailureAction()}
                    testId="failed-primary"
                  >
                    {state.failure?.button || 'Try again'}
                  </Button>
                </div>

                <p className="fs-muted" style={{ marginTop: 18 }}>
                  {state.ai === 'free'
                    ? 'Or go back and pick another AI. Those need almost no disk space.'
                    : 'Or go back and pick another AI, or begin with the free one.'}
                </p>

                <div className="fs-grow" />
                <div className="fs-footer">
                  <Button kind="quiet" size="lg" onClick={() => patch({ step: 'ai', failure: null })} testId="fs-back">
                    Back
                  </Button>
                  <Button kind="plain" size="lg" onClick={skipOut} testId="failed-not-now">
                    Not now
                  </Button>
                </div>
              </>
            )}

            {/* ---------- d-signin (It works + REAL hello proof; never made up) ---------- */}
            {state.step === 'signin' && (
              <>
                <h1 data-testid="signin-ready-title">
                  {helloRunning
                    ? `Checking ${labelForAi(state.ai, keyOwner)}...`
                    : verifiedAnswer
                      ? `${labelForAi(state.ai, keyOwner)} is ready`
                      : state.helloUntested
                        ? `${labelForAi(state.ai, keyOwner)} key saved`
                        : `${labelForAi(state.ai, keyOwner)} did not answer`}
                </h1>
                <p className="fs-sub" data-testid="signin-subtitle">
                  {helloRunning
                    ? state.ai === 'free'
                      ? 'We are saying hello. The first time can take a few minutes.'
                      : 'We are saying hello. This takes a few seconds.'
                    : verifiedAnswer
                      ? state.ai === 'free'
                        ? 'It is on this computer and needs no account. We said hello, and it answered:'
                        : state.alreadySignedIn
                          ? 'You are signed in on this computer already, so there is nothing to type. We said hello, and it answered:'
                          : 'You are signed in. We said hello, and it answered:'
                      : state.helloUntested
                        ? 'This key was saved without checking it, so nothing has answered yet.'
                        : 'Nothing came back. Check that it is running and try again.'}
                </p>

                <Card padded className="fs-hello-card" testId="signin-hello-card">
                  {helloRunning ? (
                    <div className="fs-wait-inline" role="status">
                      <span className="fs-spinner" aria-hidden="true" />
                      <span>We are saying hello...</span>
                    </div>
                  ) : verifiedAnswer ? (
                    <>
                      <div className={`fs-hello-who who-${state.ai}`}>{labelForAi(state.ai, keyOwner)}</div>
                      <p className="fs-hello-answer" data-testid="signin-hello-answer">
                        {verifiedAnswer}
                      </p>
                    </>
                  ) : (
                    <div className="fs-btn-row">
                      <Button
                        kind="plain"
                        size="sm"
                        onClick={() => {
                          helloStartedFor.current = null;
                          setHelloNonce((n) => n + 1);
                          patch({ helloUntested: false, helloAnswer: null, failure: null });
                        }}
                        testId="signin-try-hello"
                      >
                        {state.helloUntested ? 'Try saying hello' : 'Try again'}
                      </Button>
                    </div>
                  )}
                </Card>

                <p className="fs-muted" style={{ marginTop: 18 }}>
                  {state.ai === 'free'
                    ? 'What you write stays on this computer.'
                    : 'Your password never comes to Nightport. Messages go straight to the AI you picked.'}
                </p>

                <div className="fs-grow" />
                <div className="fs-footer">
                  <Button kind="quiet" size="lg" onClick={() => patch({ step: 'ai' })} testId="fs-back">
                    Back
                  </Button>
                  {connectOnly ? (
                    <Button
                      kind="main"
                      size="lg"
                      disabled={helloRunning || (!verifiedAnswer && !state.helloUntested)}
                      onClick={() => completeWith('home')}
                      testId="fs-done"
                    >
                      Done
                    </Button>
                  ) : (
                    <Button
                      kind="main"
                      size="lg"
                      disabled={helloRunning || (!verifiedAnswer && !state.helloUntested)}
                      onClick={() => patch({ step: 'safety', mode: chosenMode })}
                      testId="fs-next"
                    >
                      {!verifiedAnswer && state.helloUntested ? 'Continue without checking' : 'Next'}
                    </Button>
                  )}
                </div>
              </>
            )}

            {/* ---------- d-safety (How much may it do) ---------- */}
            {state.step === 'safety' && (
              <>
                <h1>How much may {state.ai === 'free' ? 'it' : labelForAi(state.ai, keyOwner)} do by itself?</h1>
                <p className="fs-sub">You can change this any time, for each chat.</p>

                <div className="fs-stack fs-stack-tight" role="radiogroup" aria-label="How much may it do">
                  {safetySpec.options.map((opt, idx) => {
                    const isSelected = chosenMode === opt.mode;
                    return (
                      <ChoiceCard
                        key={opt.mode}
                        role="radio"
                        tabIndex={isSelected ? 0 : -1}
                        buttonRef={(el) => {
                          safetyRadioRefs.current[idx] = el;
                        }}
                        onKeyDown={(e) =>
                          handleRadioKeys(
                            e,
                            idx,
                            safetySpec.options.length,
                            (nextIdx) => patch({ mode: safetySpec.options[nextIdx]!.mode }),
                            safetyRadioRefs.current,
                          )
                        }
                        title={opt.label}
                        subtitle={opt.detail}
                        selected={isSelected}
                        trailing={
                          idx === 0 && safetySpec.options.length > 1 ? <Tag tone="brand">Suggested</Tag> : undefined
                        }
                        onClick={() => patch({ mode: opt.mode })}
                        testId={`safety-mode-${opt.mode}`}
                      />
                    );
                  })}
                </div>

                {safetySpec.note && (
                  <p className="fs-muted" style={{ marginTop: 14 }} data-testid="safety-note">
                    {/* Here it is for new chats too, not for one chat. */}
                    {safetySpec.note.replace(/^Only for this chat\. /, '')}
                  </p>
                )}

                <Card padded className="fs-undo-info" testId="safety-undo-card">
                  <Icon name="undo" size={18} />
                  <div>
                    <strong>Nightport copies a folder first.</strong>
                    <p className="fs-muted">
                      When you add a folder, Nightport makes a copy of its files. A new chat there says when it is done,
                      and what you can undo from then on.
                    </p>
                  </div>
                </Card>

                <div className="fs-grow" />
                <div className="fs-footer">
                  <Button kind="quiet" size="lg" onClick={() => patch({ step: 'signin' })} testId="fs-back">
                    Back
                  </Button>
                  <Button
                    kind="main"
                    size="lg"
                    onClick={() => patch({ step: 'ready', mode: chosenMode })}
                    testId="fs-next"
                  >
                    Next
                  </Button>
                </div>
              </>
            )}

            {/* ---------- d-ready (You are ready) ---------- */}
            {state.step === 'ready' && (
              <>
                <h1 className="fs-h1-hero">You are ready</h1>
                <p className="fs-lead">What would you like to do first?</p>

                {state.goal && (
                  <div style={{ marginBottom: 14 }}>
                    <ChoiceCard
                      icon="opinion"
                      title="Go on with what you wrote"
                      subtitle={state.goal}
                      selected
                      chevron
                      onClick={() => completeWith('goal')}
                      testId="ready-continue-goal"
                    />
                  </div>
                )}

                <Card>
                  <Row
                    icon="folder"
                    title="Work on something I have"
                    subtitle="Pick a folder, then say what should change"
                    chevron
                    onClick={() => completeWith('pick-folder')}
                    testId="ready-pick-folder"
                  />
                  <Row
                    icon="sparkle"
                    title="Make something new"
                    subtitle="A website, an app, a game, a small tool"
                    chevron
                    onClick={() => {
                      setNewProjectError(null);
                      setNewProjectOpen(true);
                    }}
                    testId="ready-make-new"
                  />
                  <Row
                    icon="opinion"
                    title="Just ask questions"
                    subtitle="Write, plan or learn. No files needed"
                    chevron
                    onClick={() => completeWith('ask-questions')}
                    testId="ready-ask"
                  />
                  <Row
                    icon="phone"
                    title="Put Nightport on my phone"
                    subtitle="Say yes or no from the sofa"
                    chevron
                    onClick={() => completeWith('phone')}
                    testId="ready-phone"
                  />
                </Card>

                <div className="fs-grow" />
                <div className="fs-footer">
                  <Button kind="quiet" size="lg" onClick={() => patch({ step: 'safety' })} testId="fs-back">
                    Back
                  </Button>
                  <Button kind="main" size="lg" onClick={() => completeWith('home')} testId="ready-go-home">
                    Go to Home
                  </Button>
                </div>
              </>
            )}
          </main>

          <aside className="fs-art" aria-hidden="true">
            <FirstStartArt mood={MOOD_FOR[state.step]} />
          </aside>
        </div>
      </div>

      {keyDialogOpen && (
        <AddKeyDialog
          store={store}
          onClose={() => setKeyDialogOpen(false)}
          onConnected={({ profileId, owner, untested }) => {
            setKeyDialogOpen(false);
            setKeyOwner(owner);
            helloStartedFor.current = null;
            setHelloNonce((n) => n + 1);
            patch({
              step: 'signin',
              ai: 'key',
              profileId,
              alreadySignedIn: false,
              helloAnswer: null,
              helloUntested: Boolean(untested),
              failure: null,
            });
          }}
        />
      )}

      {newProjectOpen && (
        <Dialog
          title="Make something new"
          subtitle="Nightport makes a new, empty folder for it."
          dirty={Boolean(newProjectName.trim())}
          onClose={() => setNewProjectOpen(false)}
          testId="dialog-new-project"
          footer={
            <>
              <Button kind="plain" onClick={() => setNewProjectOpen(false)} data-cancel>
                Cancel
              </Button>
              <Button
                kind="main"
                disabled={newProjectBusy || !newProjectName.trim()}
                onClick={() => void createNewProjectAndStart()}
                testId="new-project-create"
              >
                {newProjectBusy ? 'Creating...' : 'Create and start'}
              </Button>
            </>
          }
        >
          <form
            className="fs-dialog-body"
            onSubmit={(e) => {
              e.preventDefault();
              void createNewProjectAndStart();
            }}
          >
            <Field label="What is it called?" htmlFor={newProjNameId}>
              <TextInput
                id={newProjNameId}
                autoFocus
                maxLength={80}
                value={newProjectName}
                disabled={newProjectBusy}
                onChange={(e) => {
                  setNewProjectName(e.target.value);
                  setNewProjectError(null);
                }}
                placeholder="For example: Birthday card"
                testId="new-project-name"
              />
            </Field>
            <div className="fs-place-row">
              <span className="fs-muted" data-testid="new-project-place">
                It goes in {newProjectPlace ? r.path(newProjectPlace) : '...'}
              </span>
              <Button
                kind="quiet"
                size="sm"
                disabled={newProjectBusy}
                onClick={() =>
                  void unwrap(api.projects.pickPlace())
                    .then(setNewProjectPlace)
                    .catch((e: unknown) => setNewProjectError(e instanceof Error ? e.message : String(e)))
                }
                testId="new-project-change-place"
              >
                Change
              </Button>
            </div>
            {newProjectError && <Notice tone="danger" message={r.text(newProjectError)} testId="new-project-error" />}
          </form>
        </Dialog>
      )}
    </div>
  );
}

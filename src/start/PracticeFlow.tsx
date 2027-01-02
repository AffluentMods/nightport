import { useEffect, useRef, useState } from 'react';
import type { PracticeState } from '../../electron/shared/types';
import { api, unwrap } from '../api';
import { BrandMark, Button, Card, Fold, Icon, Tag } from '../ui';
import './first-start.css';

const DEFAULT_REQUEST = 'Make the weather page look like a sunny sky.';

const STEPS = ['Ask for a change', 'Look at it', 'Say yes', 'Take it back'] as const;

function WeatherPreview({ sunny, compact }: { sunny: boolean; compact?: boolean }) {
  return (
    <div
      className={`fs-weather ${sunny ? 'is-sunny' : 'is-plain'} ${compact ? 'is-compact' : ''}`}
      data-sunny={sunny ? 'true' : 'false'}
    >
      <div className="fs-weather-city">Lisbon</div>
      <div className="fs-weather-temp">21&deg;</div>
      <div className="fs-weather-desc">Sunny, light breeze</div>
    </div>
  );
}

export interface PracticeFlowProps {
  /** True during first start ("Next: pick your AI"); false when opened later from Home/Help ("Finish"). */
  duringFirstStart: boolean;
  /** Optional saved stage (0..4) when returning after app close. */
  initialStage?: number;
  onStageChange?(stage: number): void;
  /** User pressed Skip or Finish / Next: pick your AI. */
  onDone(): void;
  onSkip(): void;
}

/**
 * Interactive one-minute practice flow (d-practice).
 * Operates on a real temporary folder on disk via api.practice.* (one change, one undo, no AI needed).
 */
export function PracticeFlow({ duringFirstStart, initialStage = 0, onStageChange, onDone, onSkip }: PracticeFlowProps) {
  const [stage, setStageRaw] = useState<number>(() => Math.max(0, Math.min(4, initialStage)));
  const [prompt, setPrompt] = useState(DEFAULT_REQUEST);
  const [sentText, setSentText] = useState(DEFAULT_REQUEST);
  const [sandbox, setSandbox] = useState<PracticeState | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const logRef = useRef<HTMLDivElement>(null);
  // Each step takes away the button that was pressed: the next step gets the keyboard.
  useEffect(() => {
    if (stage === 0) inputRef.current?.focus();
    else logRef.current?.focus();
  }, [stage]);
  const initialStageRef = useRef(initialStage);
  const onStageChangeRef = useRef(onStageChange);
  onStageChangeRef.current = onStageChange;

  const setStage = (next: number) => {
    setStageRaw(next);
    onStageChangeRef.current?.(next);
  };

  useEffect(() => {
    let alive = true;
    void unwrap(api.practice.prepare())
      .then((s) => {
        if (!alive) return;
        setSandbox(s);
        // If resuming directly at stage 3 (kept), make sure disk matches stage 3.
        if (initialStageRef.current === 3 && !s.applied) {
          void unwrap(api.practice.apply()).then((next) => alive && setSandbox(next));
        }
      })
      .catch((e: unknown) => {
        if (alive) setError(e instanceof Error ? e.message : String(e));
      });
    return () => {
      alive = false;
    };
  }, []);

  // Advance brief "reading the page" stage (1) to Before/After review (2) automatically.
  useEffect(() => {
    if (stage !== 1) return;
    const t = setTimeout(() => {
      setStageRaw(2);
      onStageChangeRef.current?.(2);
    }, 350);
    return () => clearTimeout(t);
  }, [stage]);

  const finishAndClean = (cb: () => void) => {
    void api.practice.cleanup().catch(() => undefined);
    cb();
  };

  const sendPractice = () => {
    const clean = prompt.trim() || DEFAULT_REQUEST;
    setSentText(clean);
    setError(null);
    setStage(1);
  };

  const keepChange = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const next = await unwrap(api.practice.apply());
      setSandbox(next);
      setStage(3);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const undoChange = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const next = await unwrap(api.practice.undo());
      setSandbox(next);
      setStage(4);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const liveSunny = sandbox ? sandbox.applied : stage === 3;
  const endLabel = duringFirstStart ? 'Next: pick your AI' : 'Finish';

  return (
    <div className="fs-shell fs-practice-shell" data-testid="practice-flow">
      {duringFirstStart && (
        <header className="fs-topbar">
          <div className="fs-brand">
            <BrandMark />
            <span>Nightport</span>
          </div>
          <span className="fs-topbar-spacer" />
          <span className="fs-topbar-note">Practice. These files are made up</span>
          <Button kind="quiet" size="sm" onClick={() => finishAndClean(onSkip)} testId="practice-skip">
            Skip
          </Button>
        </header>
      )}
      {!duringFirstStart && (
        <header className="fs-practice-subbar">
          <span className="fs-topbar-note">Practice. These files are made up</span>
          <Button kind="quiet" size="sm" onClick={() => finishAndClean(onSkip)} testId="practice-skip">
            Back to Home
          </Button>
        </header>
      )}

      <div className="fs-practice-grid">
        <aside className="fs-practice-rail" aria-label="Practice steps">
          <div className="fs-practice-rail-title">Your first change</div>
          <p className="fs-muted">About a minute</p>
          <ol className="fs-practice-steps">
            {STEPS.map((label, idx) => {
              const done = idx < stage;
              const active = idx === stage;
              return (
                <li
                  key={label}
                  className={`fs-practice-step ${done ? 'is-done' : active ? 'is-active' : ''}`}
                  aria-current={active ? 'step' : undefined}
                  data-testid={`practice-step-${idx + 1}`}
                >
                  <span className="fs-practice-num" aria-hidden="true">
                    {done ? <Icon name="check" size={14} /> : idx + 1}
                  </span>
                  <span className="fs-practice-step-label">{label}</span>
                </li>
              );
            })}
          </ol>
        </aside>

        <main className="fs-practice-main">
          <div className="fs-practice-log" ref={logRef} tabIndex={-1}>
            {error && (
              <Card padded tone="danger">
                <p role="alert">{error}</p>
              </Card>
            )}

            {stage === 0 && (
              <div className="fs-practice-intro" data-testid="practice-stage-0">
                <h1>Ask for a change, in your own words</h1>
                <p className="fs-sub">We wrote one for you. Press Send.</p>
              </div>
            )}

            {stage >= 1 && (
              <>
                <div className="fs-practice-me" data-testid="practice-sent">
                  {sentText}
                </div>

                {stage === 1 && (
                  <div className="fs-practice-reply" role="status" data-testid="practice-stage-1">
                    <span className="fs-spinner" aria-hidden="true" />
                    <span>Reading the page, then making the change</span>
                  </div>
                )}

                {stage >= 2 && (
                  <div className="fs-practice-reply-col" data-testid={`practice-stage-${stage}`}>
                    <p className="fs-practice-say">
                      {stage === 2
                        ? 'I can give the page a blue sky and make the temperature easy to read. Nothing changes until you say so.'
                        : stage === 3
                          ? 'Done. Look at the live page.'
                          : 'The page is white again.'}
                    </p>

                    {stage < 4 && (
                      <Card padded className="fs-practice-diff-card">
                        <div className="fs-practice-ba">
                          <div>
                            <div className="fs-ba-label">Before</div>
                            <WeatherPreview sunny={false} compact />
                          </div>
                          <div>
                            <div className="fs-ba-label">After</div>
                            <WeatherPreview sunny={true} compact />
                          </div>
                        </div>

                        <Fold summary="Show the code" testId="practice-code-fold">
                          <pre className="fs-code-diff">{sandbox?.diff ?? ''}</pre>
                        </Fold>

                        {stage === 2 ? (
                          <div className="fs-btn-row">
                            <Button
                              kind="main"
                              disabled={busy}
                              onClick={() => void keepChange()}
                              testId="practice-keep"
                            >
                              Keep changes
                            </Button>
                            <Button kind="quiet" disabled={busy} onClick={() => setStage(0)} testId="practice-leave">
                              No, leave it
                            </Button>
                          </div>
                        ) : (
                          <div className="fs-btn-row">
                            <Tag tone="ok" testId="practice-kept-tag">
                              Kept
                            </Tag>
                          </div>
                        )}
                      </Card>
                    )}

                    {stage === 3 && (
                      <Card padded className="fs-practice-undo-card">
                        <h2>Changed your mind?</h2>
                        <p className="fs-sub">Try it now: take the change back.</p>
                        <div className="fs-btn-row">
                          <Button
                            kind="main"
                            icon="undo"
                            disabled={busy}
                            onClick={() => void undoChange()}
                            testId="practice-undo"
                          >
                            Undo
                          </Button>
                          <Button kind="quiet" onClick={() => finishAndClean(onDone)} testId="practice-finish-early">
                            {endLabel}
                          </Button>
                        </div>
                      </Card>
                    )}

                    {stage === 4 && (
                      <Card padded className="fs-practice-done-card" testId="practice-done">
                        <div role="status">
                          <h2>It is back as it was. You are done</h2>
                          <p className="fs-sub">
                            Ask, look, say yes, and undo when you like. That is all there is to it.
                          </p>
                        </div>
                        <div className="fs-btn-row">
                          <Button kind="main" onClick={() => finishAndClean(onDone)} testId="practice-next-ai">
                            {endLabel}
                          </Button>
                        </div>
                      </Card>
                    )}
                  </div>
                )}
              </>
            )}
          </div>

          {stage === 0 && (
            <div className="fs-practice-composer">
              <div className="fs-practice-box">
                <textarea
                  ref={inputRef}
                  aria-label="Ask for a change"
                  rows={2}
                  value={prompt}
                  onChange={(e) => setPrompt(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault();
                      sendPractice();
                    }
                  }}
                  data-testid="practice-input"
                />
                <div className="fs-practice-box-bar">
                  <span className="fs-muted">Made-up files, nothing is sent</span>
                  <Button kind="main" size="sm" icon="send" onClick={sendPractice} testId="practice-send">
                    Send
                  </Button>
                </div>
              </div>
            </div>
          )}
        </main>

        <aside className="fs-practice-pane" aria-label="Live preview" data-testid="practice-live-pane">
          <div className="fs-pane-head">The page, live</div>
          <WeatherPreview sunny={liveSunny} />
          {sandbox && (
            <p className="fs-muted fs-sandbox-path" data-testid="practice-file-path">
              This page is in a practice folder that is deleted when you finish.{' '}
              {sandbox.applied ? 'Your change is in it.' : 'It is as it was.'}
            </p>
          )}
        </aside>
      </div>
    </div>
  );
}

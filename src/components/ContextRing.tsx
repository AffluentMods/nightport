import { useEffect, useId, useRef, useState } from 'react';
import type { ChatUsage, PlanUsage, PlanWindow, ProviderId } from '../../electron/shared/types';
import { Icon, MODEL_NAMES } from './Icon';
import { contextLevel } from '../words';
import { windowName } from './AccountUsage';

/** "Max", "Team", "Plus": the plan's name as its maker writes it. */
const planWord = (p: string) => p[0]!.toUpperCase() + p.slice(1);

/** As Claude's panel names them: "Session · 5 hours", "Weekly · all models", "Weekly · Fable". */
function popName(w: PlanWindow, provider: ProviderId): string {
  if (w.id === 'five_hour') return 'Session · 5 hours';
  if (w.id === 'seven_day') return provider === 'claude' ? 'Weekly · all models' : 'Weekly';
  return w.label.replace(/,\s*/, ' · ');
}

/** "Resets 8:27 PM" today, "Resets Thu 6:00 AM" this week, "Resets Dec 9" further off. */
function resetShort(iso: string | null, now = Date.now()): string {
  if (!iso) return '';
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return '';
  const d = new Date(t);
  const time = d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  const days = Math.round((new Date(d).setHours(0, 0, 0, 0) - new Date(now).setHours(0, 0, 0, 0)) / 86_400_000);
  if (days <= 0) return `Resets ${time}`;
  if (days < 7) return `Resets ${d.toLocaleDateString('en-US', { weekday: 'short' })} ${time}`;
  return `Resets ${d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}`;
}

/** Beside the ring, where room is short: "Session", "Weekly", or the window's own label. */
const shortName = (w: PlanWindow) => (w.id === 'five_hour' ? 'Session' : w.id === 'seven_day' ? 'Weekly' : w.label);

const num = (n: number) => n.toLocaleString('en-US');

/** What this chat's spend means, in words, by who answers and how they're paid. */
function costWords(provider: ProviderId, usage: ChatUsage, credential: string | null): string {
  const dollars = `$${usage.costUsd.toFixed(usage.costUsd < 1 ? 3 : 2)}`;
  switch (provider) {
    case 'claude':
      return credential === 'none' || credential === 'oauth'
        ? `About ${dollars} at API prices. Your Claude plan covers it.`
        : `About ${dollars}, as Claude Code estimates it.`;
    case 'claude-api':
      return `${dollars}, as the Anthropic API reported it.`;
    case 'ollama':
      return 'Free: it runs on this PC.';
    default:
      return `Covered by your ${MODEL_NAMES[provider]} plan.`;
  }
}

interface Props {
  provider: ProviderId;
  usage: ChatUsage;
  credential: string | null;
  /** That AI's plan limits (Claude's account, Codex's ChatGPT plan, Gemini's Google AI plan); null when it has none. */
  limits?: PlanUsage | null;
  /** Opens Account & Usage (Claude chats). */
  onOpenUsage?(): void;
}

/**
 * This AI's usage, at the right under the message box: how full the chat's context is (a ring,
 * dashed when the model doesn't report it), then its plan's session and weekly limits, with the
 * details a click away.
 */
export function ContextRing({ provider, usage, credential, limits, onOpenUsage }: Props) {
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const panelId = useId();
  const known = Boolean(usage.contextUsed && usage.contextMax);
  const pct = known ? Math.min(100, (usage.contextUsed! / usage.contextMax!) * 100) : 0;
  const level = contextLevel(pct);
  const shown = pct > 0 && pct < 1 ? '<1' : String(Math.round(pct));

  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => {
      if (!wrap.current?.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener('mousedown', away);
    return () => window.removeEventListener('mousedown', away);
  }, [open]);

  const r = 7;
  const c = 2 * Math.PI * r;
  // The session and weekly windows; per-model windows stay in the details.
  const windows = limits?.available ? limits.windows : [];
  const main = windows.filter((w) => w.id === 'five_hour' || w.id === 'seven_day').slice(0, 2);
  // Beside the ring only when the status bar doesn't already show them: it shows Claude's plan, so a
  // Claude chat shows only its context here; a Codex or Gemini chat shows its own plan's windows.
  const beside = provider === 'claude' ? [] : main;
  const label = [
    known ? `Context ${shown}% full: ${num(usage.contextUsed!)} of ${num(usage.contextMax!)} tokens` : 'This chat',
    ...main.map((w) => `${windowName(w)} ${Math.round(w.usedPercent)}% used`),
  ].join('. ');

  return (
    <div
      className="context-ring-wrap"
      ref={wrap}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && open) {
          e.stopPropagation();
          setOpen(false);
          button.current?.focus();
        }
      }}
    >
      <button
        ref={button}
        type="button"
        className={`ghost small context-ring is-${known ? level : 'unknown'}`}
        aria-expanded={open}
        aria-controls={panelId}
        aria-label={label}
        title={label}
        onClick={() => setOpen((o) => !o)}
        data-testid="context-ring"
      >
        <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
          <circle className="ring-track" cx="9" cy="9" r={r} />
          {known && (
            <circle
              className="ring-fill"
              cx="9"
              cy="9"
              r={r}
              strokeDasharray={`${(pct / 100) * c} ${c}`}
              transform="rotate(-90 9 9)"
            />
          )}
        </svg>
        {known && (
          <span className="ring-pct" data-testid="context-pct">
            {shown}%
          </span>
        )}
        {beside.map((w) => (
          <span
            key={w.id}
            className={`limit-chip is-${contextLevel(w.usedPercent)}`}
            data-testid={`limit-chip-${w.id}`}
          >
            {shortName(w)} <span className="limit-chip-pct">{Math.round(w.usedPercent)}%</span>
          </span>
        ))}
      </button>
      {open && (
        <div
          className="context-pop"
          id={panelId}
          role="region"
          aria-label={windows.length ? 'Plan usage limits' : "This chat's usage"}
          data-testid="context-pop"
        >
          {windows.length > 0 && (
            <>
              <div className="pop-head">
                <h3>
                  Plan usage limits
                  {limits?.plan && <span className="pop-plan"> · {planWord(limits.plan)}</span>}
                </h3>
                {onOpenUsage && (
                  <button
                    type="button"
                    className="ghost small pop-see-all"
                    onClick={() => {
                      setOpen(false);
                      onOpenUsage();
                    }}
                    data-testid="pop-open-usage"
                  >
                    See all
                    <Icon name="chevronRight" size={13} />
                  </button>
                )}
              </div>
              <ul className="pop-limits" data-testid="pop-limits">
                {windows.map((w) => {
                  const pct = Math.round(w.usedPercent);
                  const reset = resetShort(w.resetsAt);
                  const name = popName(w, provider);
                  return (
                    <li key={w.id} data-testid={`pop-limit-${w.id}`}>
                      <div className="pop-limit-head">
                        <span className="pop-limit-name">{name}</span>
                        {reset && <span className="pop-limit-reset">{reset}</span>}
                        <span className={`pop-limit-pct is-${contextLevel(pct)}`}>{pct}%</span>
                      </div>
                      <div
                        className="limit-bar"
                        role="meter"
                        aria-label={name}
                        aria-valuemin={0}
                        aria-valuemax={100}
                        aria-valuenow={pct}
                      >
                        <span
                          className={`limit-fill ${{ ok: '', warn: 'is-warn', danger: 'is-danger' }[contextLevel(pct)]}`}
                          style={{ width: `${Math.min(100, pct)}%` }}
                        />
                      </div>
                    </li>
                  );
                })}
              </ul>
            </>
          )}
          {/* How full the context is, only when the model reports it. */}
          {known && (
            <div className="pop-context" data-testid="context-numbers">
              <div className="pop-limit-head">
                <span className="pop-limit-name">Context</span>
                <span className="pop-limit-reset">
                  {num(usage.contextUsed!)} of {num(usage.contextMax!)} tokens
                </span>
                <span className={`pop-limit-pct is-${level}`}>{shown}%</span>
              </div>
              {level !== 'ok' && (
                <p className={`context-warn is-${level}`}>
                  {level === 'danger' ? 'Almost full.' : 'Getting full.'} Start a new chat for a new topic; when it
                  fills, the oldest turns get summarized or left out.
                </p>
              )}
            </div>
          )}
          {/* Spend, for the AIs with no plan to show: the API key, the local model. */}
          {windows.length === 0 && (
            <>
              <h3>This chat</h3>
              <p data-testid="chat-tokens">
                {num(usage.inputTokens)} tokens in, {num(usage.outputTokens)} out
              </p>
              <p className="muted">{costWords(provider, usage, credential)}</p>
            </>
          )}
        </div>
      )}
    </div>
  );
}

import type { CardLink, MessageRoute, OperatorCard, Tier } from '../../electron/shared/types';
import { useEffect, useId, useRef, useState } from 'react';
import { Icon, MODEL_NAMES } from './Icon';
import './router.css';

// Phase 10.5: the router's chip on my messages, and the cards my commands show.

const TIER_LIST: Tier[] = [1, 2, 3];

/** Sends a message to another tier: a real button opening a short menu, closed by Esc or a click outside. */
function TierMenu({ label, current, onPick }: { label: string; current: Tier | null; onPick(tier: Tier): void }) {
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const menuId = useId();
  useEffect(() => {
    if (!open) return;
    wrap.current?.querySelector<HTMLButtonElement>('[role="menuitem"]')?.focus();
    const onDown = (e: MouseEvent) => {
      if (!wrap.current?.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener('mousedown', onDown);
    return () => window.removeEventListener('mousedown', onDown);
  }, [open]);
  return (
    <div
      className="route-menu-wrap"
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
        className="route-btn"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={menuId}
        onClick={() => setOpen((o) => !o)}
        data-testid="route-change"
      >
        {label}
        <Icon name="chevronDown" size={12} />
      </button>
      {open && (
        <div className="route-menu" role="menu" id={menuId} aria-label="Send this to another tier">
          {TIER_LIST.filter((t) => t !== current).map((t) => (
            <button
              key={t}
              type="button"
              role="menuitem"
              onClick={() => {
                setOpen(false);
                onPick(t);
              }}
              data-testid={`route-tier-${t}`}
            >
              Send to Tier {t}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * How the router placed a message. A prefix routed it: "Routed to Tier 2 (Codex)". No prefix (D2):
 * it stayed here, and the classifier's pick is a suggestion: a bordered strip with Send to <model>
 * and Choose model.
 */
export function RouteChip({ route, onChange }: { route: MessageRoute; onChange(tier: Tier): void }) {
  // A failed classifier suggests nothing worth showing; the event is still logged.
  if (route.rule === 'fallback') return null;
  const suggested = route.rule === 'classifier' && route.suggestedTier !== null && route.suggestedTier !== route.tier;
  if (suggested) {
    const who = route.suggestedProvider ? MODEL_NAMES[route.suggestedProvider] : `Tier ${route.suggestedTier}`;
    return (
      <div
        className="route-chip suggested route-suggest"
        role="group"
        aria-label={`Suggested model: ${who}`}
        title={`The router suggests Tier ${route.suggestedTier}${route.suggestedProvider ? ` (${who})` : ''}`}
        data-testid="route-chip"
        data-rule={route.rule}
      >
        <Icon name="handoff" size={13} />
        <span className="route-label">
          Suggested: <strong>{who}</strong>
          <span className="route-why">{route.reason}</span>
        </span>
        <button
          type="button"
          className="route-btn primary"
          onClick={() => onChange(route.suggestedTier!)}
          data-testid="route-send-there"
        >
          Send to {who}
        </button>
        <TierMenu label="Choose model" current={route.tier} onPick={onChange} />
      </div>
    );
  }
  const label =
    route.rule === 'classifier'
      ? `Tier ${route.tier} fits: ${route.reason}`
      : route.tier === null
        ? `Sent to ${MODEL_NAMES[route.provider]}: ${route.reason}`
        : `Routed to Tier ${route.tier} (${MODEL_NAMES[route.provider]}): ${route.reason}`;
  return (
    <div className="route-chip" data-testid="route-chip" data-rule={route.rule}>
      <Icon name="handoff" size={12} />
      <span className="route-label">{label}</span>
      <TierMenu label="Change" current={route.tier} onPick={onChange} />
    </div>
  );
}

/** A command's answer. Shown here only: never stored as a message, never sent to a model. */
/** "Claude: 2 turns, 300 tokens" as a label on the left and its value on the right; other text as it is. */
function keyValue(text: string) {
  const m = /^([^:\n]{1,32}): (.+)$/s.exec(text);
  if (!m || /[/@]/.test(m[1]!)) return text;
  return (
    <>
      <span className="op-key">{m[1]}</span>
      {/* Read and copied as "Tier 3: Claude, ready"; shown as two columns. */}
      <span className="visually-hidden">: </span>
      <span className="op-val">{m[2]}</span>
    </>
  );
}

export function OperatorCardView({
  card,
  onLink,
  onClose,
}: {
  card: OperatorCard;
  onLink(link: CardLink): void;
  onClose(): void;
}) {
  return (
    <div className="operator-card" role="status" data-testid="operator-card" data-command={card.command}>
      <div className="operator-head">
        <Icon name="terminal" size={14} />
        <span className="operator-command">{card.command}</span>
        <strong>{card.title}</strong>
        <button type="button" className="ghost small icon-only" aria-label="Close" onClick={onClose}>
          <Icon name="x" size={13} />
        </button>
      </div>
      {card.sections.map((s, i) => (
        <div key={i} className="operator-section">
          {s.heading && <div className="operator-heading">{s.heading}</div>}
          {s.image && <img className="operator-image" src={s.image} alt="" data-testid="operator-image" />}
          {s.pre !== undefined && (
            <pre className="operator-pre" data-testid="operator-pre" tabIndex={0}>
              {s.pre}
            </pre>
          )}
          <ul>
            {s.rows.map((r, j) => (
              <li key={j}>
                {r.link ? (
                  <button type="button" className="link" onClick={() => onLink(r.link!)}>
                    {r.text}
                  </button>
                ) : (
                  keyValue(r.text)
                )}
              </li>
            ))}
          </ul>
        </div>
      ))}
      <div className="operator-foot">Only you see this. It isn't sent to any model or kept in the chat.</div>
    </div>
  );
}

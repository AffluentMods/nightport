import type { CardLink, MessageRoute, OperatorCard, Tier } from '../../electron/shared/types';
import { Icon, MODEL_NAMES } from './Icon';

// Phase 10.5: the router's chip on my messages, and the cards my commands show.

const TIER_LIST: Tier[] = [1, 2, 3];

/**
 * How the router placed a message. A prefix routed it: "Routed to Tier 2 (Codex)". No prefix (D2):
 * it stayed here, and the classifier's tier is a suggestion with "Send there instead".
 */
export function RouteChip({ route, onChange }: { route: MessageRoute; onChange(tier: Tier): void }) {
  // A failed classifier suggests nothing worth showing; the event is still logged.
  if (route.rule === 'fallback') return null;
  const suggested = route.rule === 'classifier' && route.suggestedTier !== null && route.suggestedTier !== route.tier;
  const label =
    route.rule === 'classifier'
      ? suggested
        ? `Suggested: Tier ${route.suggestedTier}${route.suggestedProvider ? ` (${MODEL_NAMES[route.suggestedProvider]})` : ''}: ${route.reason}`
        : `Tier ${route.tier} fits: ${route.reason}`
      : route.tier === null
        ? `Sent to ${MODEL_NAMES[route.provider]}: ${route.reason}`
        : `Routed to Tier ${route.tier} (${MODEL_NAMES[route.provider]}): ${route.reason}`;
  return (
    <div className={`route-chip${suggested ? ' suggested' : ''}`} data-testid="route-chip" data-rule={route.rule}>
      <Icon name="handoff" size={12} />
      <span className="route-label">{label}</span>
      {suggested && (
        <button
          type="button"
          className="ghost small"
          onClick={() => onChange(route.suggestedTier!)}
          data-testid="route-send-there"
        >
          Send there instead
        </button>
      )}
      <select
        className="route-change"
        aria-label="Send this to another tier"
        value=""
        onChange={(e) => e.target.value && onChange(Number(e.target.value) as Tier)}
        data-testid="route-change"
      >
        <option value="">Change</option>
        {TIER_LIST.filter((t) => t !== route.tier).map((t) => (
          <option key={t} value={t}>
            Send to Tier {t}
          </option>
        ))}
      </select>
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

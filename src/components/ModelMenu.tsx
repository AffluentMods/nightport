import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { currentModel } from '../../electron/shared/models';
import type { EffortLevel, ModelOption } from '../../electron/shared/types';
import type { Answerer } from '../answerers';
import { isReady, useReadiness, withReadiness } from '../aiReady';
import { Icon } from './Icon';

// The model button under the message box and its menu, as Claude's app has them: this chat's
// models, a check on the one in use and its number key, then Effort, More models and Switch to
// another AI (which asks first), each opening to the side. Arrow keys move, a number picks, Right opens
// a side menu, Left or Esc closes it, Esc closes the menu and gives focus back to the button.

export const EFFORT_WORDS: Record<EffortLevel, string> = {
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  xhigh: 'Extra high',
  max: 'Max',
};

/** On the button, where room is short: "Extra" for extra high, as Claude's shows it. */
const EFFORT_SHORT: Record<EffortLevel, string> = { ...EFFORT_WORDS, xhigh: 'Extra' };

/** Ultracode (Claude) or Ultra (Codex): the model splits bigger jobs across several agents by itself. */
export interface UltraChoice {
  name: 'Ultracode' | 'Ultra';
  on: boolean;
  /** Codex's is an effort of its own, above Max; Claude's goes with any effort. */
  isEffort: boolean;
}

const ULTRA_ABOUT = 'Splits bigger jobs across several agents. Uses your plan faster.';

/** How many models are in the menu itself; the rest are under More models. */
const MAIN = 5;

/** "Per use" for a model billed per use (Gemini's API key models). */
const badgeOf = (m: ModelOption) => (m.group ? 'Per use' : null);

type Side = 'effort' | 'more' | 'switch' | null;

export function ModelPicker({
  providerName,
  models,
  loadingModels,
  onRetry,
  chosen,
  sessionModel,
  effort,
  efforts,
  ultra = null,
  onModel,
  onEffort,
  onUltra,
  others = [],
  onSwitch,
}: {
  providerName: string;
  models: ModelOption[];
  loadingModels: boolean;
  onRetry(): void;
  /** The chat's own choice; null: the provider's default. */
  chosen: string | null;
  sessionModel: string | null;
  effort: EffortLevel | null;
  /** The levels the model in use takes; none: no Effort row. */
  efforts: readonly EffortLevel[];
  /** Null: the model in use has no such mode, and there is no row for it. */
  ultra?: UltraChoice | null;
  onModel(value: string): void;
  onEffort(level: EffortLevel | null): void;
  onUltra?(on: boolean): void;
  /** The other AIs and accounts this chat can move to; none: no such row. */
  others?: readonly Answerer[];
  onSwitch?(to: Answerer): void;
}) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const current = currentModel(models, chosen, sessionModel);
  const name = current?.displayName ?? chosen ?? sessionModel ?? 'Default model';
  const badge = current ? badgeOf(current) : null;

  return (
    <>
      <button
        ref={button}
        type="button"
        className="ghost small model-button"
        aria-haspopup="menu"
        aria-expanded={open}
        title={`Model and effort for this ${providerName} chat`}
        onClick={() => setOpen((o) => !o)}
        data-testid="model-button"
      >
        <span className="model-name">{name}</span>
        {(ultra?.on || effort) && (
          <span className="model-effort" data-testid="model-button-effort">
            {ultra?.on ? ultra.name : EFFORT_SHORT[effort!]}
          </span>
        )}
        {badge && <span className="model-badge">{badge}</span>}
      </button>
      {open && (
        <ModelMenu
          anchor={button.current}
          providerName={providerName}
          models={models}
          loadingModels={loadingModels}
          onRetry={onRetry}
          current={current}
          chosen={chosen}
          effort={effort}
          efforts={efforts}
          ultra={ultra}
          onModel={onModel}
          onEffort={onEffort}
          onUltra={onUltra}
          others={others}
          onSwitch={onSwitch}
          onClose={(giveBack) => {
            setOpen(false);
            if (giveBack) button.current?.focus();
          }}
        />
      )}
    </>
  );
}

function ModelMenu({
  anchor,
  providerName,
  models,
  loadingModels,
  onRetry,
  current,
  chosen,
  effort,
  efforts,
  ultra,
  onModel,
  onEffort,
  onUltra,
  others,
  onSwitch,
  onClose,
}: {
  anchor: HTMLElement | null;
  providerName: string;
  models: ModelOption[];
  loadingModels: boolean;
  onRetry(): void;
  current: ModelOption | null;
  chosen: string | null;
  effort: EffortLevel | null;
  efforts: readonly EffortLevel[];
  ultra: UltraChoice | null;
  onModel(value: string): void;
  onEffort(level: EffortLevel | null): void;
  onUltra?(on: boolean): void;
  others: readonly Answerer[];
  onSwitch?(to: Answerer): void;
  onClose(giveBack: boolean): void;
}) {
  const readiness = useReadiness();
  const menu = useRef<HTMLDivElement>(null);
  const sideMenu = useRef<HTMLUListElement>(null);
  const [pos, setPos] = useState<{ left: number; bottom: number } | null>(null);
  const [side, setSide] = useState<Side>(null);
  const [sideTop, setSideTop] = useState(0);
  const [sideLeft, setSideLeft] = useState(0);
  const sideFrom = useRef<HTMLButtonElement | null>(null);

  const ungrouped = models.filter((m) => !m.group);
  const main = ungrouped.slice(0, MAIN);
  // The current model stays in view even when it's one of the rest.
  if (current && !main.includes(current) && !current.group) main.push(current);
  const more = models.filter((m) => !main.includes(m));
  const isOn = (m: ModelOption) => m === current || (chosen !== null && m.value === chosen);

  // Above the button, its left edge with the button's, kept inside the window.
  useLayoutEffect(() => {
    if (!anchor || !menu.current) return;
    const a = anchor.getBoundingClientRect();
    const w = menu.current.getBoundingClientRect().width;
    setPos({
      left: Math.max(8, Math.min(a.left, window.innerWidth - w - 8)),
      bottom: Math.max(8, window.innerHeight - a.top + 6),
    });
  }, [anchor]);

  const placed = pos !== null;
  useLayoutEffect(() => {
    if (!placed) return;
    const on = menu.current?.querySelector<HTMLButtonElement>('[aria-checked="true"]');
    (on ?? menu.current?.querySelector<HTMLButtonElement>('button'))?.focus();
  }, [placed, models]);

  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (menu.current?.contains(t) || sideMenu.current?.contains(t) || anchor?.contains(t)) return;
      onClose(false);
    };
    const onAway = () => onClose(false);
    document.addEventListener('mousedown', onDown);
    window.addEventListener('resize', onAway);
    window.addEventListener('blur', onAway);
    return () => {
      document.removeEventListener('mousedown', onDown);
      window.removeEventListener('resize', onAway);
      window.removeEventListener('blur', onAway);
    };
  }, [anchor, onClose]);

  const openSide = (which: Side, from: HTMLButtonElement, focusFirst: boolean) => {
    const r = from.getBoundingClientRect();
    const box = menu.current!.getBoundingClientRect();
    sideFrom.current = from;
    setSideTop(r.top - 6);
    // To the right of the menu, or to its left when the window ends first.
    setSideLeft(box.right + 250 < window.innerWidth ? box.right + 4 : box.left - 254);
    setSide(which);
    if (focusFirst)
      requestAnimationFrame(() => {
        const on = sideMenu.current?.querySelector<HTMLButtonElement>('[aria-checked="true"]');
        (on ?? sideMenu.current?.querySelector<HTMLButtonElement>('button'))?.focus();
      });
  };

  // Keep the side menu inside the window once its dimensions are known.
  useLayoutEffect(() => {
    if (!side || !sideMenu.current) return;
    const rect = sideMenu.current.getBoundingClientRect();
    setSideTop((t) => Math.max(8, Math.min(t, window.innerHeight - rect.height - 8)));
    if (menu.current) {
      const box = menu.current.getBoundingClientRect();
      setSideLeft(
        box.right + rect.width + 8 < window.innerWidth ? box.right + 2 : Math.max(8, box.left - rect.width - 2),
      );
    }
  }, [side]);

  const pick = (value: string) => {
    onModel(value);
    onClose(true);
  };
  const pickEffort = (level: EffortLevel | null) => {
    onEffort(level);
    onClose(true);
  };

  const moveIn = (root: HTMLElement | null, e: React.KeyboardEvent) => {
    const buttons = [...(root?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? [])];
    const i = buttons.indexOf(document.activeElement as HTMLButtonElement);
    const go = (n: number) => buttons[(n + buttons.length) % buttons.length]?.focus();
    if (e.key === 'ArrowDown') go(i + 1);
    else if (e.key === 'ArrowUp') go(i - 1);
    else if (e.key === 'Home') go(0);
    else if (e.key === 'End') go(buttons.length - 1);
    else return false;
    return true;
  };

  const onMenuKey = (e: React.KeyboardEvent) => {
    const active = document.activeElement as HTMLElement | null;
    const n = Number(e.key);
    if (moveIn(menu.current, e)) {
      setSide(null);
    } else if (Number.isInteger(n) && n >= 1 && n <= main.length && !e.ctrlKey && !e.altKey) {
      pick(main[n - 1]!.value);
    } else if (e.key === 'ArrowRight' && active?.dataset.side) {
      openSide(active.dataset.side as Side, active as HTMLButtonElement, true);
    } else if (e.key === 'Escape') {
      onClose(true);
    } else if (e.key === 'Tab') {
      onClose(false);
    } else return;
    e.preventDefault();
    e.stopPropagation();
  };

  const onSideKey = (e: React.KeyboardEvent) => {
    if (moveIn(sideMenu.current, e)) {
      // moved
    } else if (e.key === 'ArrowLeft' || e.key === 'Escape') {
      setSide(null);
      sideFrom.current?.focus();
    } else if (e.key === 'Tab') {
      onClose(false);
    } else return;
    e.preventDefault();
    e.stopPropagation();
  };

  const row = (m: ModelOption, key: string | null, inSide = false) => {
    const badge = badgeOf(m);
    return (
      <li key={m.value} role="none">
        <button
          type="button"
          role="menuitemradio"
          aria-checked={isOn(m)}
          className="menu-item model-row"
          title={m.description || undefined}
          onClick={() => pick(m.value)}
          onMouseEnter={inSide ? undefined : () => setSide(null)}
          data-testid={`model-option-${m.value}`}
        >
          <span className="menu-label">{m.displayName}</span>
          {badge && <span className="model-badge">{badge}</span>}
          <span className="model-row-end">
            {isOn(m) && <Icon name="check" size={15} />}
            {key && <span className="menu-hint">{key}</span>}
          </span>
        </button>
      </li>
    );
  };

  const groups = [...new Set(more.map((m) => m.group ?? ''))];
  /** Codex's Ultra stands in for the effort while it's on; picking an effort turns it off. */
  const ultraEffort = Boolean(ultra?.on && ultra.isEffort);
  const shownEffort = ultraEffort ? null : effort;

  return (
    <>
      <div
        ref={menu}
        className="menu model-menu"
        role="menu"
        aria-label={`${providerName} model`}
        style={pos ? { left: pos.left, bottom: pos.bottom } : { visibility: 'hidden', left: 0, bottom: 0 }}
        onKeyDown={onMenuKey}
        data-testid="model-menu"
      >
        <ul role="none">
          {models.length === 0 ? (
            <li role="none">
              <button
                type="button"
                role="menuitem"
                className="menu-item model-row"
                aria-disabled={loadingModels}
                onClick={() => {
                  if (!loadingModels) onRetry();
                }}
              >
                <span className="menu-label">{loadingModels ? 'Loading models...' : 'Retry loading models'}</span>
              </button>
            </li>
          ) : (
            main.length === 0 && (
              <li role="none">
                <button type="button" role="menuitemradio" aria-checked className="menu-item model-row" disabled>
                  <span className="menu-label">Default model</span>
                  <span className="menu-hint">{providerName} picks</span>
                </button>
              </li>
            )
          )}
          {main.map((m, i) => row(m, String(i + 1)))}
        </ul>
        {(efforts.length > 0 || ultra || more.length > 0 || others.length > 0) && (
          <ul role="none" className="menu-separator">
            {efforts.length > 0 && (
              <li role="none">
                <button
                  type="button"
                  role="menuitem"
                  aria-haspopup="menu"
                  aria-expanded={side === 'effort'}
                  className="menu-item model-row"
                  data-side="effort"
                  onClick={(e) => openSide('effort', e.currentTarget, true)}
                  onMouseEnter={(e) => openSide('effort', e.currentTarget, false)}
                  data-testid="model-menu-effort"
                >
                  <span className="menu-label">Effort</span>
                  <span className="model-row-end">
                    <span className="model-row-value">
                      {shownEffort ? EFFORT_WORDS[shownEffort] : ultra?.on && ultra.isEffort ? ultra.name : 'Auto'}
                    </span>
                    <Icon name="chevronRight" size={14} />
                  </span>
                </button>
              </li>
            )}
            {ultra && (
              <li role="none">
                <button
                  type="button"
                  role="menuitemcheckbox"
                  aria-checked={ultra.on}
                  className="menu-item model-row model-ultra"
                  // The menu stays open: the switch shows what it did.
                  onClick={() => onUltra?.(!ultra.on)}
                  onMouseEnter={() => setSide(null)}
                  data-testid="model-menu-ultra"
                >
                  <span className="model-ultra-words">
                    <span className="menu-label">{ultra.name}</span>
                    <span className="model-ultra-about">{ULTRA_ABOUT}</span>
                  </span>
                  <span className="model-row-end">
                    <span className="model-ultra-switch" aria-hidden="true" />
                  </span>
                </button>
              </li>
            )}
            {more.length > 0 && (
              <li role="none">
                <button
                  type="button"
                  role="menuitem"
                  aria-haspopup="menu"
                  aria-expanded={side === 'more'}
                  className="menu-item model-row"
                  data-side="more"
                  onClick={(e) => openSide('more', e.currentTarget, true)}
                  onMouseEnter={(e) => openSide('more', e.currentTarget, false)}
                  data-testid="model-menu-more"
                >
                  <span className="menu-label">More models</span>
                  <span className="model-row-end">
                    <Icon name="chevronRight" size={14} />
                  </span>
                </button>
              </li>
            )}
            {others.length > 0 && (
              <li role="none">
                <button
                  type="button"
                  role="menuitem"
                  aria-haspopup="menu"
                  aria-expanded={side === 'switch'}
                  className="menu-item model-row"
                  data-side="switch"
                  onClick={(e) => openSide('switch', e.currentTarget, true)}
                  onMouseEnter={(e) => openSide('switch', e.currentTarget, false)}
                  data-testid="model-menu-switch"
                >
                  <span className="menu-label">Switch to another AI</span>
                  <span className="model-row-end">
                    <Icon name="chevronRight" size={14} />
                  </span>
                </button>
              </li>
            )}
          </ul>
        )}
      </div>
      {side && (
        <ul
          ref={sideMenu}
          className="menu model-menu model-side"
          role="menu"
          aria-label={side === 'effort' ? 'Effort' : side === 'switch' ? 'Switch to another AI' : 'More models'}
          style={{ top: sideTop, left: sideLeft }}
          onKeyDown={onSideKey}
          data-testid={side === 'effort' ? 'effort-menu' : side === 'switch' ? 'switch-menu' : 'more-models-menu'}
        >
          {side === 'effort' &&
            [null, ...efforts].map((level) => (
              <li key={level ?? 'auto'} role="none">
                <button
                  type="button"
                  role="menuitemradio"
                  aria-checked={!ultraEffort && effort === level}
                  className="menu-item model-row"
                  title={level ? undefined : `${providerName} decides how hard to think`}
                  onClick={() => pickEffort(level)}
                  data-testid={`effort-option-${level ?? 'auto'}`}
                >
                  <span className="menu-label">{level ? EFFORT_WORDS[level] : 'Auto'}</span>
                  <span className="model-row-end">
                    {!ultraEffort && effort === level && <Icon name="check" size={15} />}
                  </span>
                </button>
              </li>
            ))}
          {side === 'switch' &&
            others.map((o) => (
              <li key={o.key} role="none">
                <button
                  type="button"
                  role="menuitem"
                  className="menu-item model-row"
                  onClick={() => {
                    onClose(true);
                    onSwitch?.(o);
                  }}
                  data-testid={`switch-to-${o.key}`}
                >
                  <span className="menu-label">{withReadiness(o.name, isReady(readiness, o))}</span>
                </button>
              </li>
            ))}
          {side === 'more' &&
            groups.map((g) => (
              <li key={g || 'rest'} role="none" className={g ? 'model-group' : undefined}>
                {g && <div className="model-group-label">{g}</div>}
                <ul role="none">{more.filter((m) => (m.group ?? '') === g).map((m) => row(m, null, true))}</ul>
              </li>
            ))}
        </ul>
      )}
    </>
  );
}

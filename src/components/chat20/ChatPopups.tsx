import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type {
  Chat,
  ChatPermissionMode,
  ChatUsage,
  EffortLevel,
  ModelOption,
  PlanUsage,
  Project,
  ProviderId,
  SlashCommandInfo,
} from '../../../electron/shared/types';
import { mainWindows } from '../../../electron/shared/usage-words';
import { isReady, useReadiness } from '../../aiReady';
import { isVersion, type Answerer } from '../../answerers';
import { useRedactor } from '../../recording';
import { STARTERS } from '../../starters';
import { HERE } from '../../systemWords';
import { Button, Card, ChoiceCard, Dialog, Field, Fold, Row, SearchField, Segments, Switch, TextInput } from '../../ui';
import { contextLevel } from '../../words';
import { Icon } from '../Icon';
import type { UltraChoice } from '../ModelMenu';
import {
  EXACT_LEVELS,
  activePermissionOption,
  aiAvatarInfo,
  aiDisplayName,
  aiPermissionSpec,
  answererDisplayName,
  effortToTier,
  tierToEffort,
  type ThinkTier,
} from './aiPermissions';

/* ---------- Shared anchored popover container (keyboard Esc + outside click + viewport clamp) ---------- */

function AnchoredPopover({
  anchor,
  label,
  wide = false,
  placement = 'above',
  onClose,
  testId,
  children,
}: {
  anchor: HTMLElement | null;
  label: string;
  wide?: boolean;
  placement?: 'above' | 'below';
  onClose(returnFocus: boolean): void;
  testId: string;
  children: ReactNode;
}) {
  const popRef = useRef<HTMLDivElement>(null);
  const [style, setStyle] = useState<{ left: number; top?: number; bottom?: number; maxHeight: number } | null>(null);

  useLayoutEffect(() => {
    const el = popRef.current;
    if (!anchor || !el) return;
    const rect = anchor.getBoundingClientRect();
    const width = el.getBoundingClientRect().width || (wide ? 400 : 360);
    const left = Math.max(8, Math.min(rect.left, window.innerWidth - width - 8));
    if (placement === 'below') {
      const top = Math.min(window.innerHeight - 160, rect.bottom + 6);
      setStyle({ left, top, maxHeight: Math.min(520, window.innerHeight - top - 8) });
    } else {
      const bottom = Math.max(8, window.innerHeight - rect.top + 6);
      // With large text it can be higher than the room over its button: then it scrolls, and hides nothing.
      setStyle({ left, bottom, maxHeight: Math.min(520, window.innerHeight - bottom - 8) });
    }
  }, [anchor, placement, wide]);

  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (popRef.current?.contains(t) || anchor?.contains(t)) return;
      onClose(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose(true);
        return;
      }
      if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && popRef.current?.contains(document.activeElement)) {
        const items = [...popRef.current.querySelectorAll<HTMLElement>('.chat20-pop-item:not(:disabled)')];
        if (items.length > 0) {
          e.preventDefault();
          const idx = items.indexOf(document.activeElement as HTMLElement);
          const next =
            idx === -1
              ? e.key === 'ArrowDown'
                ? 0
                : items.length - 1
              : (idx + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
          items[next]?.focus();
        }
      }
    };
    const onResize = () => onClose(false);
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey, true);
    window.addEventListener('resize', onResize);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey, true);
      window.removeEventListener('resize', onResize);
    };
  }, [anchor, onClose]);

  useEffect(() => {
    if (!style) return;
    const first =
      popRef.current?.querySelector<HTMLElement>('[aria-checked="true"], button:not(:disabled)') ?? popRef.current;
    first?.focus();
  }, [style]);

  return (
    <div
      ref={popRef}
      className={`chat20-popover${wide ? ' is-wide' : ''}`}
      role="dialog"
      aria-label={label}
      tabIndex={-1}
      style={
        style
          ? {
              left: style.left,
              maxHeight: style.maxHeight,
              ...(style.top !== undefined ? { top: style.top } : { bottom: style.bottom }),
            }
          : { left: -9999, top: -9999 }
      }
      data-testid={testId}
    >
      {children}
    </div>
  );
}

function AiBadge({ provider }: { provider: ProviderId }) {
  const info = aiAvatarInfo(provider);
  return (
    <span className={`chat20-avatar ${info.toneClass}`} aria-hidden="true">
      {info.short}
    </span>
  );
}

/* ---------- 1. Pick a project (d-pop-project) ---------- */

export function ProjectPickerPopover({
  anchor,
  projects,
  currentProjectId,
  onSelectProject,
  onSelectNoProject,
  onAddFolder,
  onClose,
}: {
  anchor: HTMLElement | null;
  projects: readonly Project[];
  currentProjectId: number;
  onSelectProject(projectId: number): void;
  onSelectNoProject(): void;
  onAddFolder(): void;
  onClose(returnFocus: boolean): void;
}) {
  const r = useRedactor();
  const realProjects = projects.filter((p) => !p.general);
  const current = projects.find((p) => p.id === currentProjectId);
  const isNoProject = Boolean(current?.general);

  return (
    <AnchoredPopover anchor={anchor} label="Work in" placement="below" onClose={onClose} testId="pop-project">
      <div className="chat20-pop-head">Work in</div>
      {realProjects.map((p) => {
        const active = p.id === currentProjectId;
        return (
          <button
            key={p.id}
            type="button"
            className="chat20-pop-item"
            role="menuitemradio"
            aria-checked={active}
            onClick={() => {
              onSelectProject(p.id);
              onClose(true);
            }}
            data-testid={`pop-project-${p.id}`}
          >
            <Icon name="folder" size={16} />
            <span className="chat20-pop-text">
              <span className="chat20-pop-title">{r.name(p.name)}</span>
              <span className="chat20-pop-sub is-path">{r.path(p.path)}</span>
            </span>
            {active && <Icon name="check" size={16} />}
          </button>
        );
      })}
      {realProjects.length > 0 && <div className="chat20-pop-sep" role="separator" />}
      <button
        type="button"
        className="chat20-pop-item"
        role="menuitemradio"
        aria-checked={isNoProject}
        onClick={() => {
          onSelectNoProject();
          onClose(true);
        }}
        data-testid="pop-project-none"
      >
        <Icon name="opinion" size={16} />
        <span className="chat20-pop-text">
          <span className="chat20-pop-title">No project</span>
          <span className="chat20-pop-sub">Just talk. No files</span>
        </span>
        {isNoProject && <Icon name="check" size={16} />}
      </button>
      <button
        type="button"
        className="chat20-pop-item"
        onClick={() => {
          onClose(false);
          onAddFolder();
        }}
        data-testid="pop-project-add"
      >
        <Icon name="plus" size={16} />
        <span className="chat20-pop-text">
          <span className="chat20-pop-title">Add a folder</span>
        </span>
      </button>
    </AnchoredPopover>
  );
}

/* ---------- 2. Who answers (d-pop-ai) ---------- */

export function WhoAnswersPopover({
  anchor,
  provider,
  profileId = null,
  profileMissing = false,
  name,
  limits,
  models,
  canPickModels = provider !== 'api',
  loadingModels = false,
  modelsFailed = false,
  onRetryModels,
  chosenModel,
  effort,
  efforts,
  ultra,
  others,
  onSelectProvider,
  onSelectModel,
  onSelectEffort,
  onSelectUltra,
  onClose,
}: {
  anchor: HTMLElement | null;
  provider: ProviderId;
  profileId?: string | null;
  profileMissing?: boolean;
  /** Who answers now, with the account when there are several. */
  name: string;
  limits: PlanUsage | null;
  models: readonly ModelOption[];
  /** True when this AI offers a selectable model list (false for saved API profiles). */
  canPickModels?: boolean;
  loadingModels?: boolean;
  modelsFailed?: boolean;
  onRetryModels?(): void;
  chosenModel: string | null;
  effort: EffortLevel | null;
  efforts: readonly EffortLevel[];
  ultra: UltraChoice | null;
  others: readonly Answerer[];
  onSelectProvider(to: Answerer): void;
  onSelectModel(value: string): void;
  onSelectEffort(level: EffortLevel | null): void;
  onSelectUltra?(on: boolean): void;
  onClose(returnFocus: boolean): void;
}) {
  const readiness = useReadiness();
  const [showMoreModels, setShowMoreModels] = useState(false);
  const [retried, setRetried] = useState(false);

  useEffect(() => {
    if (retried && models.length > 0) setShowMoreModels(true);
  }, [retried, models.length]);

  const weekly = limits?.available ? mainWindows(limits.windows).at(-1) : null;
  const currentUsageText =
    provider === 'ollama'
      ? 'Free, on this computer. Can not change files'
      : provider === 'api'
        ? profileMissing
          ? 'It was removed. Choose another AI below'
          : 'Saved model profile. Can not change files'
        : weekly
          ? `Your plan, ${Math.round(weekly.usedPercent)}% used`
          : isReady(readiness, { provider }) === false
            ? 'Signed out'
            : 'Ready on this computer';

  const currentTier = effortToTier(effort, efforts);

  const primaryList: {
    key: string;
    testId: string;
    provider: ProviderId;
    label: string;
    sub: string;
    active: boolean;
    target?: Answerer;
  }[] = [
    {
      key: profileId ? `current-profile-${profileId}` : `current-${provider}`,
      testId: profileId ? `pop-ai-profile-${profileId}` : `pop-ai-${provider}`,
      provider,
      label: name,
      sub: currentUsageText,
      active: true,
    },
    ...others.map((o) => {
      const ready = isReady(readiness, o);
      const sub = isVersion(o)
        ? `Your own version of ${aiDisplayName(o.provider)}${ready === false ? ' (not connected)' : ''}`
        : o.provider === 'ollama'
          ? ready === false
            ? 'Free, on this computer (not connected)'
            : 'Free, on this computer. Can not change files'
          : o.provider === 'api'
            ? 'Saved model profile. Can not change files'
            : ready === false
              ? 'Signed out'
              : 'Your plan';
      return {
        key: o.key,
        testId: o.profileId ? `pop-ai-profile-${o.profileId}` : `pop-ai-${o.provider}`,
        provider: o.provider,
        label: answererDisplayName(o),
        sub,
        active: false,
        target: o,
      };
    }),
  ];

  return (
    <AnchoredPopover anchor={anchor} label="Who answers" onClose={onClose} testId="pop-ai">
      <div className="chat20-pop-head">Who answers</div>
      {primaryList.map((item) => (
        <button
          key={item.key}
          type="button"
          className="chat20-pop-item"
          role="menuitemradio"
          aria-checked={item.active}
          onClick={() => {
            if (item.target) onSelectProvider(item.target);
            onClose(true);
          }}
          data-testid={item.testId}
        >
          <AiBadge provider={item.provider} />
          <span className="chat20-pop-text">
            <span className="chat20-pop-title">{item.label}</span>
            <span className="chat20-pop-sub">{item.sub}</span>
          </span>
          {item.active && <Icon name="check" size={16} />}
        </button>
      ))}
      {efforts.length > 0 && (
        <>
          <div className="chat20-pop-sep" role="separator" />
          <div className="chat20-pop-section">
            <span className="chat20-pop-title">How hard should it think?</span>
            <Segments<ThinkTier>
              label="How hard should it think?"
              value={currentTier}
              options={[
                { value: 'quick', label: 'Quick', testId: 'think-quick' },
                { value: 'normal', label: 'Normal', testId: 'think-normal' },
                { value: 'deep', label: 'Deep', testId: 'think-deep' },
              ]}
              onChange={(tier) => onSelectEffort(tierToEffort(tier, efforts))}
            />
            <span className="chat20-pop-sub">Deep takes longer and uses more of your plan.</span>
          </div>
        </>
      )}
      {canPickModels && models.length > 0 && (
        <>
          <div className="chat20-pop-sep" role="separator" />
          <button
            type="button"
            className="chat20-pop-item"
            aria-expanded={showMoreModels}
            onClick={() => setShowMoreModels((v) => !v)}
            data-testid="pop-ai-more-models"
          >
            <Icon name="settings" size={16} />
            <span className="chat20-pop-text">
              <span className="chat20-pop-title">More models</span>
              <span className="chat20-pop-sub">Pick an exact version</span>
            </span>
            <Icon name={showMoreModels ? 'chevronDown' : 'chevronRight'} size={15} />
          </button>
          {showMoreModels && (
            <div className="chat20-pop-section" data-testid="pop-ai-model-list">
              {models.map((m) => {
                const active = chosenModel === m.value;
                return (
                  <button
                    key={m.value}
                    type="button"
                    className="chat20-pop-item"
                    role="menuitemradio"
                    aria-checked={active}
                    onClick={() => {
                      onSelectModel(m.value);
                      onClose(true);
                    }}
                    data-testid={`pop-model-${m.value}`}
                  >
                    <span className="chat20-pop-text">
                      <span className="chat20-pop-title">{m.displayName}</span>
                      {m.description && <span className="chat20-pop-sub">{m.description}</span>}
                    </span>
                    {active && <Icon name="check" size={15} />}
                  </button>
                );
              })}
              {ultra && onSelectUltra && (
                <label className="chat20-switch-row">
                  <Switch
                    checked={ultra.on}
                    onChange={(next) => onSelectUltra(next)}
                    label={ultra.name}
                    testId="pop-ai-ultra"
                  />
                  <span>{ultra.name}</span>
                </label>
              )}
            </div>
          )}
        </>
      )}
      {canPickModels && models.length === 0 && (loadingModels || modelsFailed) && onRetryModels && (
        <>
          <div className="chat20-pop-sep" role="separator" />
          <div className="chat20-pop-section" data-testid="pop-ai-models-empty">
            <span className="chat20-pop-sub" role="status">
              {loadingModels ? 'Checking for models...' : 'Models could not be loaded.'}
            </span>
            <button
              type="button"
              role="menuitem"
              className="chat20-pop-item"
              aria-disabled={loadingModels}
              onClick={() => {
                if (loadingModels) return;
                setRetried(true);
                onRetryModels();
              }}
              data-testid="pop-ai-retry-models"
            >
              <Icon name="refresh" size={16} />
              <span className="chat20-pop-text">
                <span className="chat20-pop-title">{loadingModels ? 'Loading models...' : 'Retry loading models'}</span>
              </span>
            </button>
          </div>
        </>
      )}
    </AnchoredPopover>
  );
}

/* ---------- 3. What may it do (d-pop-mode) ---------- */

export function WhatMayItDoPopover({
  anchor,
  provider,
  mode,
  simpleView,
  onSelectMode,
  onOpenExactLevels,
  onClose,
}: {
  anchor: HTMLElement | null;
  provider: ProviderId;
  mode: ChatPermissionMode;
  simpleView: boolean;
  onSelectMode(mode: ChatPermissionMode): void;
  onOpenExactLevels(): void;
  onClose(returnFocus: boolean): void;
}) {
  const spec = aiPermissionSpec(provider);
  const name = aiDisplayName(provider);
  const activeOpt = activePermissionOption(provider, mode);
  const isCustomActive = !spec.options.some((o) => o.matches.includes(mode));

  return (
    <AnchoredPopover anchor={anchor} label={`What may ${name} do by itself?`} wide onClose={onClose} testId="pop-mode">
      <div className="chat20-pop-head">What may {name} do by itself?</div>
      {isCustomActive && (
        <>
          <button
            type="button"
            className="chat20-pop-item"
            role="menuitemradio"
            aria-checked="true"
            onClick={() => onClose(true)}
            data-testid={`pop-mode-${activeOpt.mode}`}
          >
            <Icon name={activeOpt.icon} size={16} />
            <span className="chat20-pop-text">
              <span className="chat20-pop-title">{activeOpt.label} (current)</span>
              <span className="chat20-pop-sub">{activeOpt.detail}</span>
            </span>
            <Icon name="check" size={16} />
          </button>
          <div className="chat20-pop-sep" role="separator" />
        </>
      )}
      {spec.options.map((opt) => {
        const active = opt.matches.includes(mode);
        return (
          <button
            key={opt.label}
            type="button"
            className="chat20-pop-item"
            role="menuitemradio"
            aria-checked={active}
            disabled={spec.readOnly}
            onClick={() => {
              if (!spec.readOnly) onSelectMode(opt.mode);
              onClose(true);
            }}
            data-testid={`pop-mode-${opt.mode}`}
          >
            <Icon name={opt.icon} size={16} />
            <span className="chat20-pop-text">
              <span className="chat20-pop-title">{opt.label}</span>
              <span className="chat20-pop-sub">{opt.detail}</span>
            </span>
            {active && <Icon name="check" size={16} />}
          </button>
        );
      })}
      {!simpleView && !spec.readOnly && (
        <>
          <div className="chat20-pop-sep" role="separator" />
          <button
            type="button"
            className="chat20-pop-item"
            onClick={() => {
              onClose(false);
              onOpenExactLevels();
            }}
            data-testid="pop-mode-exact-levels"
          >
            <Icon name="settings" size={16} />
            <span className="chat20-pop-text">
              <span className="chat20-pop-title">Exact levels</span>
              <span className="chat20-pop-sub">Ask first, Accept edits, Plan only, Auto, Full auto</span>
            </span>
            <Icon name="chevronRight" size={15} />
          </button>
        </>
      )}
      <div className="chat20-pop-sep" role="separator" />
      <p className="chat20-pop-note">{spec.note}</p>
    </AnchoredPopover>
  );
}

/* ---------- 4. Exact levels (d-pop-levels) ---------- */

export function ExactLevelsDialog({
  provider,
  mode,
  supportedModes,
  onSelectMode,
  onClose,
}: {
  provider: ProviderId;
  mode: ChatPermissionMode;
  supportedModes: readonly ChatPermissionMode[];
  onSelectMode(mode: ChatPermissionMode): void;
  onClose(): void;
}) {
  return (
    <Dialog
      title="Exact levels"
      subtitle="The names from before 2.0, for people who know them."
      onClose={onClose}
      testId="dialog-exact-levels"
      footer={
        <Button kind="plain" onClick={onClose}>
          Close
        </Button>
      }
    >
      <Card>
        {EXACT_LEVELS.map((lvl) => {
          const supported = supportedModes.includes(lvl.mode);
          const active = mode === lvl.mode;
          return (
            <Row
              key={lvl.mode}
              title={lvl.title}
              subtitle={supported ? lvl.detail : `${lvl.detail} (Not available on ${aiDisplayName(provider)})`}
              disabled={!supported}
              trailing={active ? <Icon name="check" size={16} /> : undefined}
              onClick={() => {
                if (!supported) return;
                onSelectMode(lvl.mode);
                onClose();
              }}
              testId={`exact-level-${lvl.mode}`}
            />
          );
        })}
      </Card>
    </Dialog>
  );
}

/* ---------- 5. Work in a separate copy (d-pop-copy) ---------- */

export function SeparateCopyDialog({
  projectName,
  onConfirm,
  onClose,
}: {
  projectName: string;
  onConfirm(): void;
  onClose(): void;
}) {
  return (
    <Dialog
      title="Work in a separate copy"
      subtitle={`This chat gets its own copy of ${projectName}. Your folder stays as it is until you bring the changes over.`}
      onClose={onClose}
      testId="dialog-separate-copy"
      footer={
        <>
          <Button data-cancel kind="quiet" onClick={onClose}>
            Cancel
          </Button>
          <Button
            kind="main"
            onClick={() => {
              onClose();
              onConfirm();
            }}
            testId="confirm-separate-copy"
          >
            Make a copy
          </Button>
        </>
      }
    >
      <Card>
        <Row
          icon="branch"
          title="Good for"
          subtitle="Two chats on one project, or trying something you may throw away"
        />
        <Row icon="importIcon" title="When it is done" subtitle="Bring the changes over, or throw the copy away" />
      </Card>
    </Dialog>
  );
}

/* ---------- 6. Add something (d-pop-attach) ---------- */

export function AddSomethingPopover({
  anchor,
  onAttachFiles,
  onScreenPick,
  onLinkChat,
  onOpenSkills,
  onClose,
}: {
  anchor: HTMLElement | null;
  onAttachFiles(): void;
  /** Present only where OS screen-snip capture (Windows ms-screenclip:) is available. */
  onScreenPick?: () => void;
  onLinkChat(): void;
  onOpenSkills(): void;
  onClose(returnFocus: boolean): void;
}) {
  return (
    <AnchoredPopover anchor={anchor} label="Add something" onClose={onClose} testId="pop-attach">
      <button
        type="button"
        className="chat20-pop-item"
        onClick={() => {
          onClose(false);
          onAttachFiles();
        }}
        data-testid="pop-attach-file"
      >
        <Icon name="file" size={16} />
        <span className="chat20-pop-text">
          <span className="chat20-pop-title">A file or picture</span>
          <span className="chat20-pop-sub">From this computer</span>
        </span>
      </button>
      {onScreenPick && (
        <button
          type="button"
          className="chat20-pop-item"
          onClick={() => {
            onClose(false);
            onScreenPick();
          }}
          data-testid="pop-attach-screen"
        >
          <Icon name="image" size={16} />
          <span className="chat20-pop-text">
            <span className="chat20-pop-title">A piece of my screen</span>
          </span>
        </button>
      )}
      <button
        type="button"
        className="chat20-pop-item"
        onClick={() => {
          onClose(false);
          onLinkChat();
        }}
        data-testid="pop-attach-chat"
      >
        <Icon name="opinion" size={16} />
        <span className="chat20-pop-text">
          <span className="chat20-pop-title">Another chat</span>
          <span className="chat20-pop-sub">So it knows what was said there</span>
        </span>
      </button>
      <button
        type="button"
        className="chat20-pop-item"
        onClick={() => {
          onClose(false);
          onOpenSkills();
        }}
        data-testid="pop-attach-skill"
      >
        <Icon name="sparkle" size={16} />
        <span className="chat20-pop-text">
          <span className="chat20-pop-title">A skill</span>
          <span className="chat20-pop-sub">A ready-made way to do a job</span>
        </span>
      </button>
    </AnchoredPopover>
  );
}

/* ---------- 7. Use a skill (d-pop-skills) ---------- */

const SKILL_DESCRIPTIONS: Record<string, string> = {
  'plan-first': 'A short plan before big changes',
  'fix-a-bug': 'Finds the real cause, then proves the fix',
  'security-check': 'Looks for ways to misuse it',
  'review-my-changes': 'Reads the whole change and lists real problems',
  'write-tests': 'Tests the normal case, the edges and the errors',
  'prove-it-works': 'Runs the real thing before saying it is done',
};

export function UseSkillDialog({
  commands,
  onPickSkill,
  onClose,
}: {
  commands: readonly SlashCommandInfo[];
  onPickSkill(skillName: string): void;
  onClose(): void;
}) {
  const [query, setQuery] = useState('');

  const skills = useMemo(() => {
    const map = new Map<string, { name: string; label: string; desc: string }>();
    for (const s of STARTERS) {
      map.set(s.skill, {
        name: s.skill,
        label: s.label,
        desc: SKILL_DESCRIPTIONS[s.skill] ?? 'Ready-made way to do this job',
      });
    }
    for (const c of commands) {
      // Nightport's and the AI's own commands are for people who type them: they are in the fold below.
      if (c.source !== 'skill') continue;
      if (!map.has(c.name)) {
        map.set(c.name, {
          name: c.name,
          label: c.name.replace(/-/g, ' ').replace(/^\w/, (ch) => ch.toUpperCase()),
          desc: c.description || 'Skill',
        });
      }
    }
    const q = query.trim().toLowerCase();
    const list = [...map.values()];
    if (!q) return list;
    return list.filter(
      (s) => s.label.toLowerCase().includes(q) || s.desc.toLowerCase().includes(q) || s.name.includes(q),
    );
  }, [commands, query]);

  const slashCommands = useMemo(() => {
    const builtIn = commands.filter((c) => c.source !== 'skill');
    if (builtIn.length > 0) return builtIn;
    return [
      { name: 'compact', description: 'Shorten what the chat remembers' },
      { name: 'status', description: 'Plans, limits and settings' },
    ];
  }, [commands]);

  return (
    <Dialog
      title="Use a skill"
      subtitle="It goes into your message. You can still add to it."
      onClose={onClose}
      testId="dialog-use-skill"
      footer={
        <Button kind="quiet" onClick={onClose}>
          Close
        </Button>
      }
    >
      <SearchField
        value={query}
        onChange={setQuery}
        label="Find a skill"
        placeholder="Find a skill"
        autoFocus
        testId="skill-search-input"
      />
      <Card>
        {skills.length === 0 ? (
          <Row title="No skills match that" subtitle="Try another word, or clear the search." />
        ) : (
          skills.map((s) => (
            <Row
              key={s.name}
              icon={s.name.includes('security') ? 'shield' : s.name.includes('fix') ? 'search' : 'pencil'}
              title={s.label}
              subtitle={s.desc}
              onClick={() => {
                onPickSkill(s.name);
                onClose();
              }}
              testId={`skill-pick-${s.name}`}
            />
          ))
        )}
      </Card>
      <Fold summary="Commands, for people who type them">
        <pre className="tool-io">
          {slashCommands.map((c) => `/${c.name.padEnd(10, ' ')} ${c.description || ''}`).join('\n')}
        </pre>
      </Fold>
    </Dialog>
  );
}

/* ---------- 8. Memory of a chat (d-pop-ring) ---------- */

export function MemoryRingPopover({
  anchor,
  provider,
  usage,
  limits,
  busy,
  onShorten,
  onOpenUsage,
  onClose,
}: {
  anchor: HTMLElement | null;
  provider: ProviderId;
  usage: ChatUsage;
  limits: PlanUsage | null;
  busy: boolean;
  onShorten(): void;
  onOpenUsage?(): void;
  onClose(returnFocus: boolean): void;
}) {
  const known = Boolean(usage.contextUsed && usage.contextMax);
  const pct = known ? Math.min(100, Math.round((usage.contextUsed! / usage.contextMax!) * 100)) : 0;
  const level = contextLevel(pct);
  const weekly = limits?.available ? mainWindows(limits.windows).at(-1) : null;
  const name = aiDisplayName(provider);

  return (
    <AnchoredPopover anchor={anchor} label="Memory of this chat" onClose={onClose} testId="pop-ring">
      <div className="chat20-pop-section">
        <span className="chat20-pop-title">{known ? `This chat's memory is ${pct}% full` : "This chat's memory"}</span>
        {known && (
          <span
            className="chat20-mem-bar"
            role="meter"
            aria-label="Chat memory used"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={pct}
          >
            <span
              className={`chat20-mem-fill${level === 'warn' ? ' is-warn' : level === 'danger' ? ' is-danger' : ''}`}
              style={{ width: `${pct}%` }}
            />
          </span>
        )}
        <p className="chat20-pop-sub">
          When it gets full, Nightport writes a short summary and the chat goes on. You lose nothing you can see.
        </p>
        <div>
          <Button
            kind="plain"
            size="sm"
            disabled={busy}
            onClick={() => {
              onClose(true);
              onShorten();
            }}
            testId="pop-ring-shorten"
          >
            Shorten it now
          </Button>
        </div>
      </div>
      <div className="chat20-pop-sep" role="separator" />
      <div className="chat20-pop-section">
        <span className="chat20-pop-sub">
          {weekly
            ? `${name} plan: ${Math.round(weekly.usedPercent)}% of this week used`
            : `${usage.inputTokens.toLocaleString('en-US')} tokens in, ${usage.outputTokens.toLocaleString('en-US')} out`}
        </span>
        {onOpenUsage && (
          <div>
            <Button
              kind="quiet"
              size="sm"
              onClick={() => {
                onClose(false);
                onOpenUsage();
              }}
              testId="pop-ring-usage"
            >
              Plans and usage
            </Button>
          </div>
        )}
      </div>
    </AnchoredPopover>
  );
}

/* ---------- 9. Rename this chat (d-pop-rename) ---------- */

export function RenameChatDialog({
  currentTitle,
  onSave,
  onClose,
}: {
  currentTitle: string;
  onSave(nextTitle: string): void;
  onClose(): void;
}) {
  const [name, setName] = useState(currentTitle);
  const trimmed = name.trim();
  const dirty = trimmed !== currentTitle.trim();

  const submit = () => {
    if (!trimmed) return;
    if (trimmed !== currentTitle) onSave(trimmed);
    onClose();
  };

  return (
    <Dialog
      title="Rename this chat"
      dirty={dirty}
      onClose={onClose}
      testId="dialog-rename-chat"
      footer={
        <>
          <Button data-cancel kind="quiet" onClick={onClose}>
            Cancel
          </Button>
          <Button kind="main" disabled={!trimmed} onClick={submit} testId="confirm-rename-chat">
            Save name
          </Button>
        </>
      }
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <Field label="Name" htmlFor="rename-chat-input">
          <TextInput
            id="rename-chat-input"
            autoFocus
            value={name}
            maxLength={140}
            onChange={(e) => setName(e.target.value)}
            data-testid="rename-chat-input"
          />
        </Field>
      </form>
    </Dialog>
  );
}

/* ---------- 10. Delete a chat (d-pop-delete) ---------- */

export function DeleteChatDialog({
  chat,
  onArchive,
  onDelete,
  onClose,
}: {
  chat: Chat;
  onArchive(): void;
  onDelete(): void;
  onClose(): void;
}) {
  const r = useRedactor();
  return (
    <Dialog
      title={`Delete "${r.name(chat.title)}"?`}
      subtitle={
        `Its messages are gone for good. Files that were only in this chat go to ${HERE.bin}. Your project stays as it is.` +
        (chat.branch ? ` Its copy on branch ${r.name(chat.branch)} is deleted too.` : '')
      }
      danger
      onClose={onClose}
      testId="dialog-delete-chat"
      footer={
        <div className="chat20-dialog-foot-split">
          <Button
            kind="plain"
            onClick={() => {
              onClose();
              onArchive();
            }}
            testId="delete-dialog-archive"
          >
            Archive it instead
          </Button>
          <div className="chat20-dialog-foot-right">
            <Button data-cancel kind="quiet" onClick={onClose} testId="delete-dialog-keep">
              Keep it
            </Button>
            <Button
              kind="danger"
              onClick={() => {
                onClose();
                onDelete();
              }}
              testId="delete-dialog-confirm"
            >
              Delete chat
            </Button>
          </div>
        </div>
      }
    />
  );
}

/* ---------- 11. Plan used up (d-pop-limit) ---------- */

/** In the same words as the card this opens from (dayAndTime), whatever the computer's language. */
const formatClock = (ts: number): string =>
  new Date(ts).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });

function formatUntil(ts: number): string {
  const mins = Math.max(1, Math.round((ts - Date.now()) / 60_000));
  if (mins < 60) return `in ${mins} ${mins === 1 ? 'minute' : 'minutes'}`;
  const hrs = Math.floor(mins / 60);
  const rem = mins % 60;
  return rem === 0 ? `in ${hrs} ${hrs === 1 ? 'hour' : 'hours'}` : `in ${hrs}h ${rem}m`;
}

export function PlanUsedUpDialog({
  providerName,
  backAt,
  fallbacks,
  onSwitchTo,
  onWaitForPlan,
  onAlwaysPreference,
  onClose,
}: {
  providerName: string;
  /** Epoch ms when the used-up plan resets, or null when unknown. */
  backAt: number | null;
  /** Every other AI that is currently ready to take over. */
  fallbacks: readonly Answerer[];
  onSwitchTo(to: Answerer): void;
  onWaitForPlan(): void;
  onAlwaysPreference?(choice: 'switch' | 'wait'): void;
  onClose(): void;
}) {
  const [selectedKey, setSelectedKey] = useState<string>(fallbacks[0]?.key ?? 'wait');
  const [everyTime, setEveryTime] = useState(false);

  const clock = backAt !== null ? formatClock(backAt) : null;
  const rel = backAt !== null ? formatUntil(backAt) : null;
  const waitSelected = selectedKey === 'wait' && clock !== null;

  const goOn = () => {
    if (waitSelected) {
      if (everyTime && onAlwaysPreference) onAlwaysPreference('wait');
      onWaitForPlan();
    } else {
      const target = fallbacks.find((f) => f.key === selectedKey) ?? fallbacks[0];
      if (target) onSwitchTo(target);
    }
    onClose();
  };

  return (
    <Dialog
      title={`${providerName}'s plan is used up`}
      subtitle={
        clock && rel
          ? `It starts again at ${clock}, ${rel}. Your chat is safe.`
          : 'Your chat is safe. Pick how you want to go on.'
      }
      onClose={onClose}
      testId="dialog-plan-limit"
      footer={
        <>
          <Button data-cancel kind="quiet" onClick={onClose}>
            Close
          </Button>
          <Button kind="main" onClick={goOn} testId="plan-limit-go-on">
            Go on
          </Button>
        </>
      }
    >
      {fallbacks.map((fb) => (
        <ChoiceCard
          key={fb.key}
          leading={<AiBadge provider={fb.provider} />}
          title={`Go on with ${answererDisplayName(fb)} now`}
          subtitle="It reads this chat first and picks up right where this one stopped."
          selected={selectedKey === fb.key}
          onClick={() => setSelectedKey(fb.key)}
          testId={`plan-limit-switch-${fb.key}`}
        />
      ))}
      {clock && (
        <ChoiceCard
          icon="clock"
          title={`Wait, and go on by itself at ${clock}`}
          subtitle="You can close this"
          selected={selectedKey === 'wait'}
          onClick={() => setSelectedKey('wait')}
          testId="plan-limit-wait"
        />
      )}
      {waitSelected && (
        <>
          <label className="chat20-switch-row">
            <Switch
              checked={everyTime}
              onChange={setEveryTime}
              label="Do this every time"
              testId="plan-limit-every-time"
            />
            <span>Do this every time</span>
          </label>
          {everyTime && (
            <p className="chat20-pop-note" data-testid="plan-limit-turn-off-note">
              You can turn this off later on the page Plans and usage, under When a plan runs out in a chat.
            </p>
          )}
        </>
      )}
    </Dialog>
  );
}

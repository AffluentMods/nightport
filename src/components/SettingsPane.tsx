import {
  Fragment,
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from 'react';
import type { ModelProfile } from '../../electron/shared/profiles';
import type { AppInfo, ProviderStatus } from '../../electron/shared/types';
import { api, unwrap } from '../api';
import { isRemote } from '../remote/bridge';
import {
  SETTINGS_ANCHOR_TO_SECTION,
  SETTINGS_GROUP_LABELS,
  settingsPageFor,
  settingsSectionsFor,
  type SettingsSectionId,
} from '../public-ui/catalog';
import { hasDesktopBridge, useProfilesStore } from '../public-ui/profilesStore';
import { clearHighlight, filterSections, HIDDEN_ATTR, matchesAll, searchWords } from '../settingsSearch';
import { AppearanceSection } from './AppearanceSection';
import { ConnectAIsSection } from './ConnectAIsPanel';
import { ConnectionsSettings } from './ConnectionsSettings';
import { CrewEditor } from './CrewEditor';
import { FirstRunOnboarding } from './FirstRunOnboarding';
import { focusEdge, rowAfterKey } from './focus-moves';
import { Icon, type IconName } from './Icon';
import { ProfileEditor } from './ProfileEditor';
import { RecordingSettings } from './RecordingSettings';
import {
  AboutSection,
  BrowserSection,
  FolderSection,
  ImagesSection,
  OnPcSection,
  PhoneSection,
  ProfileSection,
  QuickAskSection,
  SafetySection,
  SubscriptionsSection,
  ToolsSection,
  UpdatesSection,
} from './SettingsSections';
import { SettingsTabs } from './SettingsTabs';
import { StorageSection } from './StorageSection';
import { VoiceSettings } from './VoiceSettings';
import './settings-layout.css';
import './settings-redesign.css';

const headingId = (id: SettingsSectionId) => `settings-${id}`;

/** Pages that read what only the PC tells as they open, and what is said in their place on a phone. */
const ON_PC_ONLY: Partial<Record<SettingsSectionId, string>> = {
  browser: 'The browser extension and its sites are set up',
  voice: 'Dictation and quick ask are set up',
  storage: 'Storage and backups are looked after',
};

/** The page Settings was on, so it opens there again (while the app runs). */
let lastSection: SettingsSectionId = 'connections';

interface PageLink {
  /** The Settings page it stands under. */
  after: SettingsSectionId;
  page: 'notes' | 'skills' | 'orchestrator' | 'getStarted';
  label: string;
  icon: 'notes' | 'book' | 'gauge' | 'sparkle';
  testId: string;
  /** What else a search finds it by. */
  words: string;
}

/** Pages of their own that sit under a Settings page: each opens its own screen. */
const PAGE_LINKS: readonly PageLink[] = [
  {
    after: 'connections',
    page: 'getStarted',
    label: 'Get started',
    icon: 'sparkle',
    testId: 'settings-nav-get-started',
    words: 'setup first run who does what',
  },
  {
    after: 'profiles',
    page: 'orchestrator',
    label: 'Usage limits',
    icon: 'gauge',
    testId: 'settings-nav-limits',
    words: 'plan tokens cost budget cap',
  },
  {
    after: 'folder',
    page: 'notes',
    label: 'Notes',
    icon: 'notes',
    testId: 'settings-nav-notes',
    words: 'memory remember approve',
  },
  {
    after: 'folder',
    page: 'skills',
    label: 'Skills',
    icon: 'book',
    testId: 'settings-nav-skills',
    words: 'slash commands instructions',
  },
];

interface QuickJump {
  id: string;
  label: string;
  hint: string;
  section: SettingsSectionId;
  anchor: string;
  icon: IconName;
  desktopOnly?: boolean;
  /** Plain-language synonyms so users find common tasks without knowing Nightport's exact section name. */
  words: string;
}

/** Common tasks surfaced via progressive disclosure and plain-language search discovery. */
const QUICK_JUMPS: readonly QuickJump[] = [
  {
    id: 'add-key',
    label: 'Add API key or local model',
    hint: 'AIs and accounts',
    section: 'connections',
    anchor: 'settings-keys',
    icon: 'bolt',
    words: 'api key anthropic openai gemini ollama server token provider login account',
  },
  {
    id: 'theme',
    label: 'Change theme and density',
    hint: 'Appearance',
    section: 'appearance',
    anchor: 'settings-appearance',
    icon: 'eye',
    words: 'dark light mode theme color compact comfortable font size look',
  },
  {
    id: 'recording',
    label: 'Hide names for recording',
    hint: 'Recording and privacy',
    section: 'safety',
    anchor: 'settings-recording',
    icon: 'shield',
    words: 'privacy screen record stream mask redact hide secrets deny rules',
  },
  {
    id: 'phone',
    label: 'Pair phone or another PC',
    hint: 'Devices and phone',
    section: 'phone',
    anchor: 'settings-phone',
    icon: 'phone',
    words: 'mobile android qr code link remote desktop sync pc',
  },
  {
    id: 'backup',
    label: 'Back up or inspect storage',
    hint: 'Storage and backup',
    section: 'storage',
    anchor: 'settings-storage',
    icon: 'archive',
    desktopOnly: true,
    words: 'export copy data folder disk space cleanup archive',
  },
  {
    id: 'updates',
    label: 'Check version and updates',
    hint: 'About and updates',
    section: 'about',
    anchor: 'settings-updates',
    icon: 'info',
    words: 'update release notes version license debug support',
  },
];

/** The pages of their own a search finds; none without one. */
export function linksMatching(query: string): readonly PageLink[] {
  const words = searchWords(query);
  return words.length ? PAGE_LINKS.filter((l) => matchesAll(`${l.label} ${l.words}`, words)) : [];
}

/** Common tasks matching a plain-language search query. */
export function quickJumpsMatching(
  query: string,
  availableSections: readonly SettingsSectionId[],
): readonly QuickJump[] {
  const words = searchWords(query);
  if (!words.length) return [];
  const allowed = new Set(availableSections);
  return QUICK_JUMPS.filter((j) => allowed.has(j.section) && matchesAll(`${j.label} ${j.hint} ${j.words}`, words));
}

export type AiReadinessState = 'ready' | 'none' | 'unknown';

/**
 * Determines whether at least one AI (API/local connection OR ready CLI/subscription provider) can answer.
 * Returns 'unknown' while loading or when provider status failed/is unavailable so Settings never
 * claims "No AI connected yet" without confirmed data.
 */
export function computeAiReadiness({
  storeLoaded,
  connectionCount,
  providerStatuses,
}: {
  storeLoaded: boolean;
  connectionCount: number;
  providerStatuses: readonly ProviderStatus[] | null | undefined;
}): AiReadinessState {
  if (connectionCount > 0) return 'ready';
  if (Array.isArray(providerStatuses) && providerStatuses.some((s) => s.ok && !s.unused)) return 'ready';
  if (!storeLoaded || !Array.isArray(providerStatuses)) return 'unknown';
  return 'none';
}

export function SettingsPane({
  onError,
  onEditNote,
  onStartProfileChat,
  onOpenPage,
  focusAnchor,
  onClose,
}: {
  /** Closes Settings (the X, Escape, or a click outside it), back to the page under it. */
  onClose(): void;
  onError(message: string): void;
  onEditNote(path: string): void;
  onStartProfileChat?(profile: ModelProfile): void;
  /** Opens a page that sits under Settings but has its own screen: notes, skills, usage limits. */
  onOpenPage?(page: 'notes' | 'skills' | 'orchestrator' | 'getStarted'): void;
  /** Deep-link target from Command Palette, Brain, or operator cards (e.g. 'mcp-servers', 'lab-for-claude'). */
  focusAnchor?: { id: string; nonce: number } | null;
}) {
  const store = useProfilesStore();
  const desktop = hasDesktopBridge();
  const sections = settingsSectionsFor(store.edition, desktop);
  const [activeSection, setActiveSectionNow] = useState<SettingsSectionId>(() =>
    sections.some((x) => x.id === lastSection) ? lastSection : 'connections',
  );
  const setActiveSection = (id: SettingsSectionId) => {
    lastSection = id;
    setActiveSectionNow(id);
  };
  const [query, setQuery] = useState('');
  /** Heading ids kept by an active search (null when search is empty). */
  const [shown, setShown] = useState<string[] | null>(null);
  const [showOnboarding, setShowOnboarding] = useState(false);
  const [onboardingBanner, setOnboardingBanner] = useState<string | null>(null);
  const [info, setInfo] = useState<AppInfo | null>(null);
  const [backup, setBackup] = useState<string | null>(null);
  /** undefined = loading, null = failed/unavailable, array = resolved provider readiness. */
  const [providerStatuses, setProviderStatuses] = useState<readonly ProviderStatus[] | null | undefined>(() =>
    desktop && typeof api?.providers?.status === 'function' ? undefined : null,
  );
  /** Progressive disclosure for the common-tasks quick-jump drawer in the navigation rail. */
  const [quickJumpOpen, setQuickJumpOpen] = useState(false);
  /** Internal deep-link request triggered by quick-jump actions without disturbing parent focusAnchor. */
  const [localAnchor, setLocalAnchor] = useState<{ id: string; nonce: number } | null>(null);

  const pageRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const scrollerRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  const searching = query.trim().length > 0;
  const sectionIds = sections.map((s) => s.id);
  const foundLinks = onOpenPage ? linksMatching(query) : [];
  const availableQuickJumps = QUICK_JUMPS.filter((j) => (!j.desktopOnly || desktop) && sectionIds.includes(j.section));
  const matchingQuickJumps = searching ? quickJumpsMatching(query, sectionIds) : [];

  const activeTarget =
    localAnchor && (!focusAnchor || localAnchor.nonce > focusAnchor.nonce) ? localAnchor : focusAnchor;

  // Refresh live connections, profiles, and crews when Settings opens.
  useEffect(() => {
    void store.refresh();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Read live CLI/subscription provider readiness so configured users never see "No AI connected yet".
  useEffect(() => {
    if (!desktop || typeof api?.providers?.status !== 'function') {
      setProviderStatuses(null);
      return;
    }
    let alive = true;
    const loadStatus = () => {
      void unwrap(api.providers.status())
        .then((statuses) => {
          if (alive) setProviderStatuses(statuses);
        })
        .catch(() => {
          if (alive) setProviderStatuses(null);
        });
    };
    loadStatus();
    window.addEventListener('focus', loadStatus);
    return () => {
      alive = false;
      window.removeEventListener('focus', loadStatus);
    };
  }, [desktop]);

  // Deep-link handling: switch to the section containing `activeTarget.id`, then scroll, flash, and focus it.
  // Re-align briefly if sibling panels above it (Vault, Deny rules) expand asynchronously after mount.
  useEffect(() => {
    if (!activeTarget) return;
    const targetSection = SETTINGS_ANCHOR_TO_SECTION[activeTarget.id];
    if (targetSection) {
      setShowOnboarding(false);
      setQuery('');
      setActiveSection(targetSection);
    }
    let tries = 0;
    let frame = 0;
    let flashTimer = 0;
    let settleTimer = 0;
    let observer: ResizeObserver | null = null;
    let focusedOnce = false;

    const align = (el: HTMLElement) => {
      el.scrollIntoView({ block: el.tagName === 'H2' ? 'start' : 'center' });
      if (!focusedOnce) {
        focusedOnce = true;
        const control = el.querySelector<HTMLElement>('input, button, select, textarea');
        if (control) {
          control.focus({ preventScroll: true });
          el.classList.add('flash');
          flashTimer = window.setTimeout(() => el.classList.remove('flash'), 2000);
        }
      }
    };

    const go = () => {
      const el = document.getElementById(activeTarget.id);
      if (!el) {
        if (++tries < 90) frame = requestAnimationFrame(go);
        return;
      }
      align(el);
      const page = pageRef.current;
      if (page && typeof ResizeObserver !== 'undefined') {
        observer = new ResizeObserver(() => {
          const cur = document.getElementById(activeTarget.id);
          if (cur) align(cur);
        });
        observer.observe(page);
        settleTimer = window.setTimeout(() => {
          observer?.disconnect();
          observer = null;
        }, 600);
      }
    };
    frame = requestAnimationFrame(go);
    return () => {
      cancelAnimationFrame(frame);
      observer?.disconnect();
      if (flashTimer) window.clearTimeout(flashTimer);
      if (settleTimer) window.clearTimeout(settleTimer);
    };
  }, [activeTarget]);

  // Scroll to the top of the results whenever a search starts or changes so the summary bar is never clipped.
  useEffect(() => {
    if (searching) scrollerRef.current?.scrollTo({ top: 0 });
  }, [searching, query]);

  // Cross-section search: while a query is typed, all sections render into .page so
  // filterSections can inspect every heading, label, and hint and highlight matches live.
  useEffect(() => {
    const el = pageRef.current;
    if (!el) return;
    const apply = () => {
      const ids = filterSections(el, query);
      // Without a search the one page isn't laid out as the search's list is: nothing in it stays hidden.
      if (!query.trim()) for (const part of el.querySelectorAll(`[${HIDDEN_ATTR}]`)) part.removeAttribute(HIDDEN_ATTR);
      const next = query.trim() ? ids : null;
      setShown((cur) => (JSON.stringify(cur) === JSON.stringify(next) ? cur : next));
    };
    apply();
    if (!query.trim()) return;
    const watch = new MutationObserver(apply);
    watch.observe(el, { childList: true, subtree: true, characterData: true });
    return () => watch.disconnect();
  }, [query, activeSection, store.edition]);

  useEffect(() => clearHighlight, []);

  // Ctrl+F (Cmd+F) while Settings is open focuses the search bar.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        searchRef.current?.focus();
        searchRef.current?.select();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const dialogRef = useRef<HTMLDivElement>(null);
  // A field saves when I leave it: closing Settings from inside one leaves it first.
  const close = useCallback(() => {
    const at = document.activeElement;
    if (at instanceof HTMLElement && dialogRef.current?.contains(at)) at.blur();
    onClose();
  }, [onClose]);
  /** What had the focus before Settings opened (its button, mostly): it goes back there. */
  const [opener] = useState(() => document.activeElement);
  useEffect(
    () => () => {
      // Only when nothing else took it: a page or a chat opened from here keeps its own.
      const at = document.activeElement;
      if (at && at !== document.body) return;
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true });
    },
    [opener],
  );
  // The page behind is dimmed and can't be used: whatever puts the focus there, it comes back.
  useEffect(() => {
    const onFocus = (e: FocusEvent) => {
      const at = e.target;
      if (at instanceof Element && at.closest('.layout') && !at.closest('dialog, [role="alert"]'))
        dialogRef.current?.focus({ preventScroll: true });
    };
    document.addEventListener('focusin', onFocus);
    return () => document.removeEventListener('focusin', onFocus);
  }, []);
  // Escape clears a search first, wherever the focus is. Then it closes Settings, unless something on top of it or inside it used the key first.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      const t = e.target as HTMLElement | null;
      const inner = t?.closest('[role="dialog"], [role="menu"], [role="listbox"]');
      if (inner && inner !== dialogRef.current) return;
      // A window over Settings (a question, the release notes, an update) takes it, wherever the focus is.
      if ([...document.querySelectorAll('dialog:modal')].some((d) => !d.contains(dialogRef.current))) return;
      // An error over Settings takes Escape first (it dismisses the error, not Settings).
      if (document.querySelector('[data-testid="error-banner"]')) return;
      e.preventDefault();
      if (!searching) return close();
      setQuery('');
      searchRef.current?.focus();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [close, searching]);
  // The dialog takes the focus as it opens, so Tab starts inside it.
  useEffect(() => {
    if (!dialogRef.current?.contains(document.activeElement)) dialogRef.current?.focus({ preventScroll: true });
  }, []);

  // Load desktop build info when running inside Electron.
  useEffect(() => {
    if (!desktop) return;
    unwrap(api.app.info())
      .then(setInfo)
      .catch((e: unknown) => onError(e instanceof Error ? e.message : String(e)));
  }, [desktop, onError]);

  const selectSection = (id: SettingsSectionId) => {
    setActiveSection(settingsPageFor(id));
    if (searching) setQuery('');
    scrollerRef.current?.scrollTo({ top: 0 });
  };

  const jumpToTask = (jump: QuickJump) => {
    setQuickJumpOpen(false);
    setQuery('');
    setActiveSection(settingsPageFor(jump.section));
    setLocalAnchor({ id: jump.anchor, nonce: Date.now() });
  };

  // The open page's row shows in the list, however it was opened (a link, the last one I was on).
  useEffect(() => {
    dialogRef.current
      ?.querySelector('.settings-nav-item.active')
      ?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [activeSection, searching]);

  const toFirstMatch = () => {
    const first = shown?.[0];
    if (first) document.getElementById(first)?.scrollIntoView({ block: 'start' });
    else if (matchingQuickJumps[0]) jumpToTask(matchingQuickJumps[0]);
    else if (foundLinks[0]) onOpenPage?.(foundLinks[0].page);
  };

  /** The arrow keys go through the list, from the search box too. */
  const onNavKeys = (e: ReactKeyboardEvent<HTMLElement>) => {
    const items = [...e.currentTarget.querySelectorAll<HTMLElement>('.settings-nav-item')];
    const at = items.indexOf(document.activeElement as HTMLElement);
    // In the box, only the way down is the list's: the rest are for the text.
    if (at < 0 && e.key !== 'ArrowDown') return;
    if (at === 0 && e.key === 'ArrowUp') {
      e.preventDefault();
      return searchRef.current?.focus();
    }
    const to = rowAfterKey(e.key, at, items.length);
    if (to === null) return;
    e.preventDefault();
    // Focus alone can leave a name half out of the row it scrolls in (200% zoom). One that is all there stays put.
    items[to]!.focus({ preventScroll: true });
    items[to]!.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  };

  const openDataFolder = () => {
    if (!desktop) return;
    unwrap(api.app.openDataFolder()).catch((e: unknown) => onError(e instanceof Error ? e.message : String(e)));
  };

  const runBackup = () => {
    if (!desktop) return;
    void unwrap(api.data.backup())
      .then(setBackup)
      .catch((e: unknown) => onError(e instanceof Error ? e.message : String(e)));
  };

  const countForSection = (id: SettingsSectionId): number | null => {
    if (id === 'connections') return store.connections.length;
    if (id === 'profiles') return store.profiles.length;
    return null;
  };

  const renderSectionBody = (id: SettingsSectionId) => {
    // A phone's browser: the PC answers none of what these ask as they open.
    if (isRemote && ON_PC_ONLY[id]) return <OnPcSection what={ON_PC_ONLY[id]} />;
    switch (id) {
      case 'connections':
        // Plans I sign in to, then keys and model servers, then other AI apps that may use Nightport.
        return (
          <div className="pub-stack">
            <div id="settings-subscriptions">
              <SubscriptionsSection onError={onError} />
            </div>
            <div id="settings-keys">
              <ConnectionsSettings store={store} onOpenOnboarding={() => setShowOnboarding(true)} />
            </div>
            {desktop && !isRemote && (
              <div id="settings-connect">
                <ConnectAIsSection plain onError={onError} />
              </div>
            )}
          </div>
        );
      case 'profiles':
        // Profiles, then the crews made of them.
        return (
          <div className="pub-stack">
            <ProfileEditor store={store} onGoToConnections={() => selectSection('connections')} />
            <div id="settings-crews">
              <CrewEditor store={store} onGoToProfiles={() => selectSection('profiles')} />
            </div>
          </div>
        );
      case 'folder':
        return (
          <div id="settings-folder">
            <FolderSection onError={onError} onEditNote={onEditNote} />
          </div>
        );
      case 'appearance':
        return <AppearanceSection />;
      case 'safety':
        // Recording mode first: it's the one turned on and off most.
        return (
          <div className="pub-stack">
            <RecordingSettings onError={onError} />
            <SafetySection onError={onError} />
          </div>
        );
      case 'tools':
        return <ToolsSection onError={onError} />;
      case 'browser':
        return <BrowserSection onError={onError} />;
      case 'images':
        return <ImagesSection onError={onError} />;
      case 'voice':
        return (
          <div className="pub-stack">
            <VoiceSettings onError={onError} connectionCount={store.connections.length} />
            <div id="settings-quickask">
              <QuickAskSection onError={onError} />
            </div>
          </div>
        );
      case 'phone':
        return (
          <div className="pub-stack">
            {desktop && (
              <div id="settings-profile">
                <ProfileSection onError={onError} />
              </div>
            )}
            <PhoneSection store={store} onError={onError} />
          </div>
        );

      case 'storage':
        return (
          <StorageSection
            info={info}
            backup={backup}
            onOpenDataFolder={openDataFolder}
            onBackup={runBackup}
            onError={onError}
          />
        );
      case 'about':
        return (
          <div className="pub-stack">
            <div id="settings-updates">
              {isRemote ? <OnPcSection what="Updates are installed" /> : <UpdatesSection info={info} />}
            </div>
            <AboutSection store={store} info={info} />
          </div>
        );
    }
  };

  const resolvedActive = sections.some((s) => s.id === activeSection) ? activeSection : 'connections';
  const sectionsToRender = searching ? sections : sections.filter((sec) => sec.id === resolvedActive);
  const navSections = sections.filter((sec) => !shown || shown.includes(headingId(sec.id)));
  const matchedSections = searching && shown ? sections.filter((s) => shown.includes(headingId(s.id))) : [];
  const aiReadiness = computeAiReadiness({
    storeLoaded: store.loaded,
    connectionCount: store.connections.length,
    providerStatuses,
  });
  const needsFirstConnection = !isRemote && aiReadiness === 'none';

  const shell = (body: ReactNode, onboarding = false) => (
    <div
      className="settings-backdrop"
      data-testid="settings-backdrop"
      onMouseDown={(e) => {
        // A click just outside doesn't throw away a form being filled in: its Cancel or the X does.
        if (e.target === e.currentTarget && !dialogRef.current?.querySelector('.pub-editor')) close();
      }}
    >
      {/* Tab past either end goes round, inside. */}
      <span tabIndex={0} onFocus={() => focusEdge(dialogRef.current, 'last')} data-testid="settings-edge-start" />
      <div
        ref={dialogRef}
        className={`settings settings-dialog settings-redesign${onboarding ? ' settings-onboarding-host' : ''}`}
        role="dialog"
        aria-modal="true"
        aria-label="Settings"
        tabIndex={-1}
        data-testid="settings-pane"
      >
        <button
          type="button"
          className="ghost icon-only settings-close"
          onClick={close}
          aria-label="Close Settings"
          title="Close Settings (Esc)"
          data-testid="settings-close"
        >
          <Icon name="x" size={16} />
        </button>
        {body}
      </div>
      <span tabIndex={0} onFocus={() => focusEdge(dialogRef.current, 'first')} data-testid="settings-edge-end" />
    </div>
  );

  if (showOnboarding) {
    return shell(
      <FirstRunOnboarding
        store={store}
        onDismiss={() => setShowOnboarding(false)}
        onComplete={({ connection, profile }) => {
          setShowOnboarding(false);
          if (onStartProfileChat) {
            onStartProfileChat(profile);
          } else {
            setActiveSection('profiles');
            setOnboardingBanner(`Connected "${connection.label}" and created profile "${profile.name}".`);
          }
        }}
      />,
      true,
    );
  }

  const linkRow = (link: PageLink): ReactNode => (
    <button
      key={link.page}
      type="button"
      className="settings-nav-item settings-nav-sub"
      onClick={() => onOpenPage?.(link.page)}
      title={`${link.label}: opens its own page`}
      data-testid={link.testId}
    >
      <Icon name={link.icon} size={15} className="settings-nav-icon" />
      <span className="settings-nav-label">{link.label}</span>
      <span className="visually-hidden">, opens its own page</span>
      <Icon name="chevronRight" size={14} className="settings-nav-icon settings-nav-ext" />
    </button>
  );
  const linksFor = (id: SettingsSectionId): ReactNode[] =>
    onOpenPage && !searching ? PAGE_LINKS.filter((l) => l.after === id).map(linkRow) : [];

  // The list, its pages under the names of their four logical groups.
  const navItems: ReactNode[] = [];
  let group: string | null = null;
  for (const sec of navSections) {
    if (sec.group !== group) {
      group = sec.group;
      navItems.push(
        <div key={`group-${group}`} className="settings-nav-group" role="presentation">
          {SETTINGS_GROUP_LABELS[sec.group]}
        </div>,
      );
    }
    const isCurrent = !searching && resolvedActive === sec.id;
    const count = countForSection(sec.id);
    navItems.push(
      <button
        key={sec.id}
        type="button"
        className={`settings-nav-item${isCurrent ? ' active' : ''}`}
        aria-current={isCurrent ? 'page' : undefined}
        onClick={() => selectSection(sec.id)}
        data-testid={`settings-nav-${sec.id}`}
      >
        <Icon name={sec.icon} size={16} className="settings-nav-icon" />
        <span className="settings-nav-label">{sec.label}</span>
        {count !== null && count > 0 && <span className="settings-nav-count">{count}</span>}
      </button>,
      ...linksFor(sec.id),
    );
  }

  if (searching && foundLinks.length)
    navItems.unshift(
      <div key="group-links" className="settings-nav-group" role="presentation">
        Pages of their own
      </div>,
      ...foundLinks.map(linkRow),
    );

  const linkWords = `${foundLinks.map((l) => l.label).join(' and ')} ${foundLinks.length === 1 ? 'has its own page' : 'have their own pages'}`;

  return shell(
    <div className="settings-layout">
      <nav className="settings-nav" aria-label="Settings sections" onKeyDown={onNavKeys} data-testid="settings-nav">
        <div className="settings-nav-title">
          <h1>Settings</h1>
          {info?.version && (
            <span className="settings-version" title={`Nightport ${info.version}`}>
              v{info.version}
            </span>
          )}
        </div>

        <div className={`settings-search search-input-wrap${searching ? ' has-query' : ''}`}>
          <Icon name="search" />
          <input
            ref={searchRef}
            type="search"
            className="text-input search-input"
            value={query}
            placeholder="Search settings"
            title="Search settings (Ctrl+F)"
            aria-label="Search settings"
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') toFirstMatch();
              if (e.key === 'Escape' && query) {
                e.stopPropagation();
                setQuery('');
              }
            }}
            data-testid="settings-search"
          />
          {searching && (
            <button
              type="button"
              className="settings-search-clear"
              aria-label="Clear search"
              title="Clear search (Esc)"
              onClick={() => {
                setQuery('');
                searchRef.current?.focus();
              }}
              data-testid="settings-search-clear"
            >
              <Icon name="x" size={13} />
            </button>
          )}
        </div>

        {!searching && availableQuickJumps.length > 0 && (
          <div className="settings-quick-jump" data-testid="settings-quick-jump">
            <button
              type="button"
              className="settings-quick-jump-toggle"
              aria-expanded={quickJumpOpen}
              aria-controls="settings-quick-jump-list"
              onClick={() => setQuickJumpOpen((v) => !v)}
              data-testid="settings-quick-jump-toggle"
            >
              <Icon name="sparkle" size={14} className="settings-nav-icon" />
              <span className="settings-quick-jump-title">Common tasks</span>
              <Icon name={quickJumpOpen ? 'chevronDown' : 'chevronRight'} size={14} className="settings-nav-icon" />
            </button>
            {quickJumpOpen && (
              <div
                id="settings-quick-jump-list"
                className="settings-quick-jump-list"
                role="region"
                aria-label="Common tasks"
              >
                {availableQuickJumps.map((jump) => (
                  <button
                    key={jump.id}
                    type="button"
                    className="settings-jump-btn"
                    onClick={() => jumpToTask(jump)}
                    data-testid={`settings-jump-${jump.id}`}
                  >
                    <Icon name={jump.icon} size={14} className="settings-nav-icon" />
                    <span className="settings-jump-words">
                      <span className="settings-jump-label">{jump.label}</span>
                      <span className="settings-jump-hint">{jump.hint}</span>
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        <div className="settings-nav-list">{navItems}</div>
      </nav>

      <div className="settings-content" ref={scrollerRef}>
        <div className={`page${searching ? ' searching' : ''}`} ref={pageRef}>
          {onboardingBanner && (
            <div className="pub-inline-notice" role="status">
              <Icon name="check" size={14} />
              <span>{onboardingBanner}</span>
              <button
                type="button"
                className="icon-btn"
                aria-label="Dismiss notice"
                onClick={() => setOnboardingBanner(null)}
              >
                <Icon name="x" size={13} />
              </button>
            </div>
          )}

          {searching && shown && shown.length === 0 && (
            <div className="settings-empty-card" role="status" data-testid="settings-search-empty">
              <p className="muted">
                No settings match "{query.trim()}".{' '}
                {foundLinks.length > 0
                  ? `But ${linkWords} in the list.`
                  : 'Try a simpler word, or pick a common task below.'}
              </p>
              {matchingQuickJumps.length > 0 && (
                <div className="settings-jump-pills" aria-label="Suggested destinations">
                  {matchingQuickJumps.map((jump) => (
                    <button
                      key={jump.id}
                      type="button"
                      className="settings-jump-pill"
                      onClick={() => jumpToTask(jump)}
                      data-testid={`settings-suggest-${jump.id}`}
                    >
                      <Icon name={jump.icon} size={13} />
                      <span>{jump.label}</span>
                    </button>
                  ))}
                </div>
              )}
              <div className="settings-empty-actions">
                <button
                  type="button"
                  className="ghost small"
                  onClick={() => {
                    setQuery('');
                    searchRef.current?.focus();
                  }}
                >
                  Clear search
                </button>
                {matchingQuickJumps.length === 0 &&
                  availableQuickJumps.slice(0, 3).map((jump) => (
                    <button key={jump.id} type="button" className="settings-jump-pill" onClick={() => jumpToTask(jump)}>
                      <span>{jump.hint}</span>
                    </button>
                  ))}
              </div>
            </div>
          )}

          {searching && shown && shown.length > 0 && (
            <div className="settings-search-summary-bar" role="status" data-testid="settings-search-summary">
              <div className="settings-search-summary-top">
                <p className="pub-search-summary">
                  {shown.length} {shown.length === 1 ? 'page matches' : 'pages match'}
                  {foundLinks.length > 0 && `, and ${linkWords} in the list`}. Press Escape to clear.
                </p>
                <button
                  type="button"
                  className="ghost small"
                  onClick={() => {
                    setQuery('');
                    searchRef.current?.focus();
                  }}
                >
                  Clear
                </button>
              </div>
              {(matchedSections.length > 1 || matchingQuickJumps.length > 0) && (
                <div className="settings-jump-pills" aria-label="Matching sections">
                  {matchedSections.map((sec) => (
                    <button
                      key={sec.id}
                      type="button"
                      className="settings-jump-pill"
                      onClick={() => document.getElementById(headingId(sec.id))?.scrollIntoView({ block: 'start' })}
                    >
                      <Icon name={sec.icon} size={13} />
                      <span>{sec.label}</span>
                    </button>
                  ))}
                  {matchingQuickJumps
                    .filter((j) => !matchedSections.some((s) => s.id === j.section))
                    .map((jump) => (
                      <button
                        key={jump.id}
                        type="button"
                        className="settings-jump-pill"
                        onClick={() => jumpToTask(jump)}
                      >
                        <Icon name={jump.icon} size={13} />
                        <span>{jump.label}</span>
                      </button>
                    ))}
                </div>
              )}
            </div>
          )}

          {sectionsToRender.map((sec) => {
            const count = countForSection(sec.id);
            const showPrimarySetup = !searching && !isRemote && sec.id === 'connections';
            return (
              <Fragment key={sec.id}>
                {searching ? (
                  // Searching lists every page, each heading straight under the page (settingsSearch.ts
                  // groups by them).
                  <>
                    <h2 id={headingId(sec.id)} className="settings-page-title search-hit">
                      <span>{sec.label}</span>
                      {count !== null && count > 0 && <span className="count">{count}</span>}
                    </h2>
                    <div className="settings-section-body" data-section={sec.id}>
                      <p className="settings-page-desc">{sec.summary}</p>
                      {renderSectionBody(sec.id)}
                    </div>
                  </>
                ) : (
                  <>
                    {/* One page: its group context, title, single primary action, description, and tabs stay at the top while it scrolls. */}
                    <div className="settings-page-head sticky">
                      <div className="settings-page-head-row">
                        <div className="settings-page-head-words">
                          <span className="settings-page-crumb" data-testid="settings-page-crumb">
                            {SETTINGS_GROUP_LABELS[sec.group]}
                          </span>
                          <h2 id={headingId(sec.id)} className="settings-page-title">
                            <span>{sec.label}</span>
                            {count !== null && count > 0 && <span className="count">{count}</span>}
                          </h2>
                        </div>
                        {showPrimarySetup && (
                          <button
                            type="button"
                            className="primary settings-primary-cta"
                            onClick={() => setShowOnboarding(true)}
                            data-testid="settings-primary-action"
                          >
                            <Icon name="bolt" size={15} />
                            {needsFirstConnection ? 'Connect an AI' : 'Guided setup'}
                          </button>
                        )}
                      </div>
                      <p className="settings-page-desc">{sec.summary}</p>
                      <SettingsTabs body={bodyRef} scroller={scrollerRef} page={sec.id} />
                    </div>
                    <div className="settings-section-body" data-section={sec.id} ref={bodyRef}>
                      {needsFirstConnection && sec.id !== 'connections' && (
                        <div
                          className="settings-setup-callout"
                          role="region"
                          aria-label="Connect an AI"
                          data-testid="settings-setup-callout"
                        >
                          <div className="settings-setup-callout-words">
                            <strong>No AI connected yet</strong>
                            <span>Connect one provider or local model so new chats can answer.</span>
                          </div>
                          <button
                            type="button"
                            className="primary settings-primary-cta"
                            onClick={() => setShowOnboarding(true)}
                            data-testid="settings-primary-action"
                          >
                            <Icon name="bolt" size={15} />
                            Connect an AI
                          </button>
                        </div>
                      )}
                      {renderSectionBody(sec.id)}
                    </div>
                  </>
                )}
              </Fragment>
            );
          })}
        </div>
      </div>
    </div>,
  );
}

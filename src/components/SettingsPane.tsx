import { Fragment, useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import type { ModelProfile } from '../../electron/shared/profiles';
import type { AppInfo } from '../../electron/shared/types';
import { api, unwrap } from '../api';
import {
  SETTINGS_ANCHOR_TO_SECTION,
  SETTINGS_GROUP_LABELS,
  settingsSectionsFor,
  settingsPageFor,
  type SettingsSectionId,
} from '../public-ui/catalog';
import { hasDesktopBridge, useProfilesStore } from '../public-ui/profilesStore';
import { clearHighlight, filterSections } from '../settingsSearch';
import { ConnectionsSettings } from './ConnectionsSettings';
import { ConnectAIsSection } from './ConnectAIsPanel';
import { VoiceSettings } from './VoiceSettings';
import { CrewEditor } from './CrewEditor';
import { FirstRunOnboarding } from './FirstRunOnboarding';
import { Icon } from './Icon';
import { ProfileEditor } from './ProfileEditor';
import { RecordingSettings } from './RecordingSettings';
import { AppearanceSection } from './AppearanceSection';
import { SettingsTabs } from './SettingsTabs';
import { StorageSection } from './StorageSection';
import './settings-layout.css';
import {
  AboutSection,
  BrowserSection,
  FolderSection,
  ImagesSection,
  PhoneSection,
  ProfileSection,
  QuickAskSection,
  SafetySection,
  SubscriptionsSection,
  ToolsSection,
  UpdatesSection,
} from './SettingsSections';

const headingId = (id: SettingsSectionId) => `settings-${id}`;

/** The page Settings was on, so it opens there again (while the app runs). */
let lastSection: SettingsSectionId = 'connections';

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
  const sections = settingsSectionsFor(store.edition, hasDesktopBridge());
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

  const pageRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const scrollerRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  const searching = query.trim().length > 0;

  // Refresh live connections, profiles, and crews when Settings opens.
  useEffect(() => {
    void store.refresh();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Deep-link handling: switch to the section containing `focusAnchor.id`, then scroll, flash, and focus it.
  // Re-align briefly if sibling panels above it (Vault, Deny rules) expand asynchronously after mount.
  useEffect(() => {
    if (!focusAnchor) return;
    const targetSection = SETTINGS_ANCHOR_TO_SECTION[focusAnchor.id];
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
      const el = document.getElementById(focusAnchor.id);
      if (!el) {
        if (++tries < 90) frame = requestAnimationFrame(go);
        return;
      }
      align(el);
      const page = pageRef.current;
      if (page && typeof ResizeObserver !== 'undefined') {
        observer = new ResizeObserver(() => {
          const cur = document.getElementById(focusAnchor.id);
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
  }, [focusAnchor]);

  // Cross-section search: while a query is typed, all sections render into .page so
  // filterSections can inspect every heading, label, and hint and highlight matches live.
  useEffect(() => {
    const el = pageRef.current;
    if (!el) return;
    const apply = () => {
      const ids = filterSections(el, query);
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
  // Escape closes Settings, unless something on top of it or inside it used the key first.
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
      close();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [close]);
  // The dialog takes the focus as it opens, so Tab starts inside it.
  useEffect(() => {
    if (!dialogRef.current?.contains(document.activeElement)) dialogRef.current?.focus({ preventScroll: true });
  }, []);

  // Load desktop build info when running inside Electron.
  useEffect(() => {
    if (!hasDesktopBridge()) return;
    unwrap(api.app.info())
      .then(setInfo)
      .catch((e: unknown) => onError(e instanceof Error ? e.message : String(e)));
  }, [onError]);

  const selectSection = (id: SettingsSectionId) => {
    setActiveSection(settingsPageFor(id));
    if (searching) setQuery('');
    scrollerRef.current?.scrollTo({ top: 0 });
  };

  const toFirstMatch = () => {
    const first = shown?.[0];
    if (first) document.getElementById(first)?.scrollIntoView({ block: 'start' });
  };

  const openDataFolder = () => {
    if (!hasDesktopBridge()) return;
    unwrap(api.app.openDataFolder()).catch((e: unknown) => onError(e instanceof Error ? e.message : String(e)));
  };

  const runBackup = () => {
    if (!hasDesktopBridge()) return;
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
            {hasDesktopBridge() && (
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
            {hasDesktopBridge() && (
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
              <UpdatesSection info={info} />
            </div>
            <AboutSection store={store} info={info} />
          </div>
        );
    }
  };

  const resolvedActive = sections.some((s) => s.id === activeSection) ? activeSection : 'connections';
  const sectionsToRender = searching ? sections : sections.filter((sec) => sec.id === resolvedActive);
  const navSections = sections.filter((sec) => !shown || shown.includes(headingId(sec.id)));

  const shell = (body: ReactNode, onboarding = false) => (
    <div
      className="settings-backdrop"
      data-testid="settings-backdrop"
      onMouseDown={(e) => {
        // A click just outside doesn't throw away a form being filled in: its Cancel or the X does.
        if (e.target === e.currentTarget && !dialogRef.current?.querySelector('.pub-editor')) close();
      }}
    >
      <div
        ref={dialogRef}
        className={`settings settings-dialog${onboarding ? ' settings-onboarding-host' : ''}`}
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
    </div>
  );

  if (showOnboarding) {
    return shell(
      <>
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
        />
      </>,
      true,
    );
  }

  // Pages of their own that sit under a Settings page: each opens its own screen.
  const linkAfter: Partial<
    Record<
      SettingsSectionId,
      {
        page: 'notes' | 'skills' | 'orchestrator' | 'getStarted';
        label: string;
        icon: 'notes' | 'book' | 'gauge' | 'sparkle';
        testId: string;
      }[]
    >
  > = {
    connections: [{ page: 'getStarted', label: 'Get started', icon: 'sparkle', testId: 'settings-nav-get-started' }],
    profiles: [{ page: 'orchestrator', label: 'Usage limits', icon: 'gauge', testId: 'settings-nav-limits' }],
    folder: [
      { page: 'notes', label: 'Notes', icon: 'notes', testId: 'settings-nav-notes' },
      { page: 'skills', label: 'Skills', icon: 'book', testId: 'settings-nav-skills' },
    ],
  };
  const linksFor = (id: SettingsSectionId): ReactNode[] =>
    onOpenPage && !searching
      ? (linkAfter[id] ?? []).map((link) => (
          <button
            key={link.page}
            type="button"
            className="settings-nav-item settings-nav-sub"
            onClick={() => onOpenPage(link.page)}
            title={`${link.label}: opens its own page`}
            data-testid={link.testId}
          >
            <Icon name={link.icon} size={16} className="settings-nav-icon" />
            <span className="settings-nav-label">{link.label}</span>
            <Icon name="chevronRight" size={14} className="settings-nav-icon" />
          </button>
        ))
      : [];

  // The list, its pages under the names of their groups.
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

  return shell(
    <div className="settings-layout">
      <nav className="settings-nav" aria-label="Settings sections" data-testid="settings-nav">
        <div className="settings-nav-title">
          <h1>Settings</h1>
          {info?.version && (
            <span className="settings-version" title={`Nightport ${info.version}`}>
              v{info.version}
            </span>
          )}
        </div>
        <div className="settings-search search-input-wrap">
          <Icon name="search" />
          <input
            ref={searchRef}
            type="search"
            className="text-input search-input"
            value={query}
            placeholder="Search settings (Ctrl+F)"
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
        </div>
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
            <p className="muted" data-testid="settings-search-empty">
              No settings match "{query.trim()}".
            </p>
          )}

          {searching && shown && shown.length > 0 && (
            <p className="pub-search-summary">
              {shown.length} {shown.length === 1 ? 'page matches' : 'pages match'}. Press Escape to clear.
            </p>
          )}

          {sectionsToRender.map((sec) => {
            const count = countForSection(sec.id);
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
                    {/* One page: its title, line and tabs stay at the top while it scrolls. */}
                    <div className="settings-page-head sticky">
                      <h2 id={headingId(sec.id)} className="settings-page-title">
                        <span>{sec.label}</span>
                        {count !== null && count > 0 && <span className="count">{count}</span>}
                      </h2>
                      <p className="settings-page-desc">{sec.summary}</p>
                      <SettingsTabs body={bodyRef} scroller={scrollerRef} page={sec.id} />
                    </div>
                    <div className="settings-section-body" data-section={sec.id} ref={bodyRef}>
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

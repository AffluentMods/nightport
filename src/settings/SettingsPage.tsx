// Settings: nine pages in a column of its own beside the app's sidebar, and a search over every setting there is, by
// its name now and its name before 2.0 (catalog.ts). It stands over the page I was on, which stays as it was under it.
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react';
import type { ModelProfile } from '../../electron/shared/profiles';
import type { AppInfo, KeepAwakeStatus } from '../../electron/shared/types';
import { api, unwrap } from '../api';
import { rowAfterKey } from '../components/focus-moves';
import { hasDesktopBridge, useProfilesStore } from '../public-ui/profilesStore';
import { useRedactor } from '../recording';
import { isRemote } from '../remote/bridge';
import { FirstStartFlow } from '../start/FirstStartFlow';
import { Button, EmptyState, Icon, Notice, SearchField } from '../ui';
import {
  OLD_PAGES,
  SETTINGS_PAGES,
  settingsFor,
  settingsPageLabel,
  settingsPlace,
  type SettingEntry,
  type SettingsLink,
  type SettingsPageId,
} from './catalog';
import { findSettings } from './find';
import { UNFOLD, wordsOf, type SettingsContext } from './parts';
import { AboutPage } from './pages/About';
import { AisPage } from './pages/Ais';
import { CommonPage } from './pages/Common';
import { LookPage } from './pages/Look';
import { PhonePage } from './pages/Phone';
import { PrivacyPage } from './pages/Privacy';
import { StoragePage } from './pages/Storage';
import { ToolsPage } from './pages/Tools';
import { UsagePage } from './pages/Usage';
import './settings.css';

/** Somewhere on a page to show: `at`, or `part` when that isn't there just now. */
interface Target {
  at: string;
  part: string;
  nonce: number;
}

const PAGES: Record<SettingsPageId, (ctx: SettingsContext) => React.ReactNode> = {
  common: (ctx) => <CommonPage {...ctx} />,
  ais: (ctx) => <AisPage {...ctx} />,
  usage: (ctx) => <UsagePage {...ctx} />,
  phone: (ctx) => <PhonePage {...ctx} />,
  look: () => <LookPage />,
  privacy: (ctx) => <PrivacyPage {...ctx} />,
  tools: (ctx) => <ToolsPage {...ctx} />,
  storage: (ctx) => <StoragePage {...ctx} />,
  about: (ctx) => <AboutPage {...ctx} />,
};

/** A part by its id, or one setting as the search found it. Each asks once. */
export type SettingsSpot = { nonce: number } & ({ id: string } | { entry: SettingEntry });

export function SettingsPage({
  onClose,
  onError,
  onEditNote,
  onStartProfileChat,
  onOpen,
  onHelp,
  onTour,
  onAsk,
  keepAwake,
  onToggleKeepAwake,
  focusAnchor,
  onMoved,
}: {
  /** Back to the page under it (the X, or Escape). */
  onClose(): void;
  onError(message: string): void;
  onEditNote(path: string): void;
  onStartProfileChat?(profile: ModelProfile): void;
  onOpen(link: SettingsLink): void;
  onHelp(topic?: string): void;
  onTour(): void;
  /** Ask Nightport, with these words in its box. */
  onAsk?(words: string): void;
  keepAwake: KeepAwakeStatus;
  onToggleKeepAwake(): void;
  /** Where a link from elsewhere leads (catalog.ts, settingsPlace). */
  focusAnchor?: SettingsSpot | null;
  /** Another page of it is open now. */
  onMoved?(): void;
}) {
  const store = useProfilesStore();
  const r = useRedactor();
  const desktop = hasDesktopBridge();
  const [page, setPage] = useState<SettingsPageId>('common');
  const [query, setQuery] = useState('');
  const [target, setTarget] = useState<Target | null>(null);
  const [settingUp, setSettingUp] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [info, setInfo] = useState<AppInfo | null>(null);
  const pane = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLDivElement>(null);

  const entries = useMemo(() => settingsFor(store.edition), [store.edition]);
  const found = useMemo(() => findSettings(query, entries), [query, entries]);
  const searching = query.trim() !== '';

  const go = useCallback(
    (id: SettingsPageId, at?: string, part?: string) => {
      setSettingUp(false);
      setQuery('');
      setPage(id);
      onMoved?.();
      setTarget(at ? { at, part: part ?? at, nonce: Date.now() } : null);
      // In a small window the pages scroll along, so it is their box that goes back up.
      if (!at) for (const el of [scroller.current, scroller.current?.parentElement]) el?.scrollTo({ top: 0 });
    },
    [onMoved],
  );
  const openEntry = (s: SettingEntry) => (s.opens ? onOpen(s.opens) : go(s.page, s.at, s.part));

  // Told before what Settings asks for on opening: the page beside a chat (PreviewPane) goes from over it in time.
  useLayoutEffect(() => void window.dispatchEvent(new Event('nightport:opened')), []);
  useEffect(() => {
    void store.refresh();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!desktop) return;
    unwrap(api.app.info())
      .then(setInfo)
      .catch((e: unknown) => onError(wordsOf(e)));
  }, [desktop, onError]);

  useEffect(() => {
    if (!focusAnchor) return;
    if ('entry' in focusAnchor) return go(focusAnchor.entry.page, focusAnchor.entry.at, focusAnchor.entry.part);
    const place = settingsPlace(focusAnchor.id);
    if (place) go(place.page, place.at ?? undefined);
  }, [focusAnchor, go]);

  // The place a link or the search leads to: opened, scrolled to, lit for a moment, and its control focused. What is
  // above it may still be loading and push it down, so it is put right again for a moment after.
  useEffect(() => {
    if (!target) return;
    const began = Date.now();
    let timer = 0;
    let light = 0;
    let watch: ResizeObserver | null = null;
    const show = (el: HTMLElement) => {
      for (let d = el.closest('details'); d; d = d.parentElement?.closest('details') ?? null) d.open = true;
      el.scrollIntoView({ block: el.offsetHeight > (scroller.current?.clientHeight ?? 0) / 2 ? 'start' : 'center' });
    };
    const look = () => {
      const waited = Date.now() - began;
      const el =
        pane.current?.querySelector<HTMLElement>(target.at) ??
        // It doesn't show just now (no phone is connected, say): the part it would be in.
        (waited > 900 ? pane.current?.querySelector<HTMLElement>(target.part) : null);
      if (!el) {
        if (waited < 4000) timer = window.setTimeout(look, 60);
        return;
      }
      for (let f = el.closest('.sp-folding'); f; f = f.parentElement?.closest('.sp-folding') ?? null)
        f.dispatchEvent(new Event(UNFOLD));
      show(el);
      const control = el.matches('input, button, select, textarea, summary')
        ? el
        : el.querySelector<HTMLElement>('input, button, select, textarea, summary');
      control?.focus({ preventScroll: true });
      el.classList.add('flash');
      light = window.setTimeout(() => el.classList.remove('flash'), 2000);
      watch = new ResizeObserver(() => show(el));
      if (scroller.current?.firstElementChild) watch.observe(scroller.current.firstElementChild);
      timer = window.setTimeout(() => watch?.disconnect(), 600);
    };
    timer = window.setTimeout(look, 0);
    return () => {
      window.clearTimeout(timer);
      window.clearTimeout(light);
      watch?.disconnect();
    };
  }, [target]);

  // The page under this one keeps what I was doing in it, but can't be used or read out meanwhile. An error stays
  // above both.
  useEffect(() => {
    const host = pane.current?.parentElement;
    if (!host) return;
    const stilled = new Set<HTMLElement>();
    const still = () => {
      for (const el of host.children) {
        if (!(el instanceof HTMLElement) || el === pane.current || el.inert) continue;
        if (el.matches('.main-messages, dialog')) continue;
        el.inert = true;
        stilled.add(el);
      }
    };
    still();
    const watch = new MutationObserver(still);
    watch.observe(host, { childList: true });
    return () => {
      watch.disconnect();
      for (const el of stilled) el.inert = false;
    };
  }, []);

  // A field saves when I leave it: closing Settings from inside one leaves it first.
  const close = useCallback(() => {
    const at = document.activeElement;
    if (at instanceof HTMLElement && pane.current?.contains(at)) at.blur();
    onClose();
  }, [onClose]);
  /** What had the focus before (its button, mostly): it goes back there. */
  const [opener] = useState(() => document.activeElement);
  useEffect(() => {
    if (!pane.current?.contains(document.activeElement)) pane.current?.focus({ preventScroll: true });
    return () => {
      // Only when nothing else took it: a page opened from here keeps its own.
      const at = document.activeElement;
      if (at && at !== document.body) return;
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true });
    };
  }, [opener]);

  const toSearch = () => pane.current?.querySelector<HTMLInputElement>('.ui-search-input')?.focus();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        toSearch();
      }
      // While setting up, its own Escape goes back to the page.
      if (e.key !== 'Escape' || e.defaultPrevented || settingUp) return;
      // A popup, a menu or a question over Settings takes it, and so does an error: it is put away first.
      const inner = (e.target as HTMLElement | null)?.closest?.('[role="dialog"], [role="menu"], [role="listbox"]');
      if (inner || document.querySelector('dialog:modal, [aria-modal="true"], [data-testid="error-banner"]')) return;
      e.preventDefault();
      if (!searching) return close();
      setQuery('');
      toSearch();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [close, searching, settingUp]);

  // In a small window the names stand over the page: the open one is in sight when Settings opens.
  useEffect(() => {
    pane.current?.querySelector('.sp-nav-item[aria-current="page"]')?.scrollIntoView({ block: 'nearest' });
  }, []);

  /** The arrow keys go through the list, from the search box too. */
  const onListKeys = (e: ReactKeyboardEvent<HTMLElement>) => {
    const items = [...(pane.current?.querySelectorAll<HTMLElement>(searching ? '.sp-hit' : '.sp-nav-item') ?? [])];
    const at = items.indexOf(document.activeElement as HTMLElement);
    // In the box, only the way down is the list's: the rest are for the text.
    if (at < 0 && e.key !== 'ArrowDown') return;
    if (at === 0 && e.key === 'ArrowUp') {
      e.preventDefault();
      return toSearch();
    }
    const to = rowAfterKey(e.key, at, items.length);
    if (to === null) return;
    e.preventDefault();
    items[to]!.focus();
  };

  const ctx: SettingsContext = {
    store,
    desktop,
    info,
    onError,
    go,
    open: onOpen,
    editNote: onEditNote,
    help: onHelp,
    tour: onTour,
    setUp: () => setSettingUp(true),
    startChat: onStartProfileChat,
    keepAwake,
    toggleKeepAwake: onToggleKeepAwake,
  };

  return (
    <div
      ref={pane}
      className={`settings sp${settingUp ? ' settings-onboarding-host' : ''}`}
      role="region"
      aria-label="Settings"
      tabIndex={-1}
      data-testid="settings-pane"
    >
      {!settingUp && (
        <button
          type="button"
          className="sp-close"
          onClick={close}
          aria-label="Close Settings"
          title="Close Settings (Esc)"
          data-testid="settings-close"
        >
          <Icon name="x" size={16} />
        </button>
      )}
      {settingUp ? (
        <FirstStartFlow
          overlay
          connectOnly
          initialState={{ done: false, step: 'ai' }}
          store={store}
          onSkip={() => go('ais', '#set-setup')}
          onFinish={(action) => {
            go('ais');
            setNotice(
              action.verified
                ? `${r.name(action.aiLabel)} answered and is ready to use.`
                : `The key for ${r.name(action.aiLabel)} is saved. It was not checked yet.`,
            );
          }}
        />
      ) : (
        <div className="sp-layout">
          <nav className="sp-nav" aria-label="Settings" onKeyDown={onListKeys} data-testid="settings-nav">
            <SearchField
              value={query}
              onChange={setQuery}
              label="Find a setting"
              placeholder="Find a setting"
              onSubmit={() => found[0] && openEntry(found[0])}
              testId="settings-search"
            />
            <div className="sp-nav-list">
              {SETTINGS_PAGES.map((p) => {
                const here = !searching && p.id === page;
                return (
                  <button
                    key={p.id}
                    type="button"
                    className="sp-nav-item"
                    aria-current={here ? 'page' : undefined}
                    onClick={() => go(p.id)}
                    data-testid={`settings-nav-${p.id}`}
                  >
                    {p.label}
                  </button>
                );
              })}
            </div>
          </nav>

          <div className="sp-scroll" ref={scroller}>
            {searching ? (
              <div className="sp-page" onKeyDown={onListKeys} data-testid="settings-found">
                <p className="sp-found" role="status">
                  {found.length === 1 ? '1 setting' : `${found.length || 'No'} settings`} for "{query.trim()}"
                </p>
                {found.length ? (
                  <ul className="ui-card sp-hits">
                    {found.map((s) => (
                      <li key={s.id}>
                        <button
                          type="button"
                          className="ui-row sp-hit"
                          onClick={() => openEntry(s)}
                          data-testid={`settings-hit-${s.id}`}
                        >
                          <span className="ui-row-text">
                            <span className="ui-row-title">{s.name}</span>
                            <span className="ui-row-sub">
                              {s.opens ? 'A page of its own' : `In ${settingsPageLabel(s.page)}`}
                              {before(s)}
                            </span>
                          </span>
                          <Icon name="chevronRight" size={16} />
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <div data-testid="settings-search-empty">
                    <EmptyState
                      icon="search"
                      title="No setting is called that"
                      body="Try one plain word, or look further."
                      action={
                        <div className="sp-buttons">
                          <Button onClick={() => onHelp()} icon="help">
                            Look in Help
                          </Button>
                          {onAsk && !isRemote && (
                            <Button onClick={() => onAsk(query.trim())} icon="sparkle">
                              Ask Nightport
                            </Button>
                          )}
                        </div>
                      }
                    />
                  </div>
                )}
              </div>
            ) : (
              <div className="sp-page" key={page} data-section={page}>
                {notice && <Notice tone="ok" message={notice} onDismiss={() => setNotice(null)} />}
                {PAGES[page](ctx)}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

/** ". Was: Deny rules, in Recording and privacy": only what is different now. */
function before(s: SettingEntry): string {
  const old = s.from ? OLD_PAGES[s.from]?.label : undefined;
  const moved = old && old !== settingsPageLabel(s.page);
  if (s.was) return `. Was: ${s.was}${moved ? `, in ${old}` : ''}`;
  return moved ? `. Was in ${old}` : '';
}

import type { ReactNode } from 'react';
import { isRemote } from '../remote/bridge';
import { ariaKeys, useKeybindings } from '../keybindings';
import { BrandMark, Icon, type IconName } from './Icon';

export interface Location {
  icon: IconName;
  label: string;
  title?: string;
}

interface NavProps {
  sidebarOpen: boolean;
  onToggleSidebar(): void;
  canBack: boolean;
  canForward: boolean;
  onBack(): void;
  onForward(): void;
  /** Clicking the Nightport logo goes to Home. */
  onGoHome?(): void;
  /** Simple view keeps the left bar calm: back/forward appear once there is history. */
  simpleView?: boolean;
}

/**
 * The window's title bar, one bar across the whole window: the sidebar switch and the app on the left, the box that searches and asks in the middle, and the window-wide
 * buttons (recording, Tasks) on the right. Windows draws the caption buttons over its
 * right end, in the colors set in electron/main.ts. It is a drag region except for its controls.
 */
export function WindowBar({
  center,
  end,
  onOpenPalette,
  onBeforeControl,
  ...nav
}: NavProps & {
  /** Runs before any of the bar's controls acts: Settings, a dialog over the window, closes first. */
  onBeforeControl?(): void;
  /** In the middle: the box that searches, and asks Nightport. */
  center?: ReactNode;
  /** On the right, before the caption buttons. */
  end?: ReactNode;
  onOpenPalette(): void;
}) {
  const keys = useKeybindings();
  return (
    <header
      className="window-bar"
      data-testid="titlebar"
      onClickCapture={(e) => {
        // Back and forward go through history, which leaves Settings on its own (and keeps it ahead);
        // showing or hiding the sidebar leaves Settings open.
        const control = (e.target as HTMLElement).closest('button, input, select, a, label');
        if (
          control &&
          !control.matches('[data-testid="nav-back"], [data-testid="nav-forward"], [data-testid="toggle-sidebar"]')
        )
          onBeforeControl?.();
      }}
    >
      <div className="window-bar-left">
        <button
          type="button"
          className="ghost icon-only"
          onClick={nav.onToggleSidebar}
          aria-label={nav.sidebarOpen ? 'Hide the sidebar' : 'Show the sidebar'}
          title={`${nav.sidebarOpen ? 'Hide' : 'Show'} the sidebar (${keys.toggleSidebar})`}
          data-testid="toggle-sidebar"
        >
          <Icon name="sidebar" size={17} />
        </button>
        {nav.onGoHome ? (
          <button
            type="button"
            className="window-brand-btn"
            onClick={nav.onGoHome}
            title="Home"
            data-testid="brand-home"
          >
            <BrandMark />
            <span>Nightport</span>
          </button>
        ) : (
          <div className="window-brand">
            <BrandMark />
            <span>Nightport</span>
          </div>
        )}
        {(!nav.simpleView || nav.canBack || nav.canForward || isRemote) && (
          <span className="window-bar-nav">
            <button
              type="button"
              className="ghost icon-only"
              onClick={nav.onBack}
              disabled={!nav.canBack}
              aria-label="Back"
              title="Back (Alt+Left)"
              data-testid="nav-back"
            >
              <Icon name="chevronLeft" size={16} />
            </button>
            <button
              type="button"
              className="ghost icon-only"
              onClick={nav.onForward}
              disabled={!nav.canForward}
              aria-label="Forward"
              title="Forward (Alt+Right)"
              data-testid="nav-forward"
            >
              <Icon name="chevronRight" size={16} />
            </button>
            {/* On the phone's page the box in the middle isn't there, so search keeps a button. */}
            {isRemote && (
              <button
                type="button"
                className="ghost icon-only"
                onClick={onOpenPalette}
                aria-label="Search chats and commands"
                aria-keyshortcuts={ariaKeys(keys.palette)}
                title={`Search chats and commands (${keys.palette})`}
                data-testid="open-palette"
              >
                <Icon name="search" size={16} />
              </button>
            )}
          </span>
        )}
      </div>
      <div className="window-bar-center">{center}</div>
      <div className="window-bar-end">{end}</div>
    </header>
  );
}

/**
 * The page's own header, the first row of the page: an open chat puts its title and actions here
 * (into #topbar-slot and #topbar-actions); other pages show their name.
 */
export function TopBar({ location, end }: { location: Location | null; end?: ReactNode }) {
  // Full-canvas pages own their own 2.0 heading and are already active in the sidebar; skip the
  // empty title strip on desktop (keep mounted on remote/phone where tests anchor to it).
  if (
    !isRemote &&
    !end &&
    location &&
    (location.label === 'Home' ||
      location.label === 'Brain' ||
      location.label === 'Projects' ||
      location.label === 'Library' ||
      location.label === 'Guides' ||
      location.label === 'Team up' ||
      location.label === 'Help' ||
      location.label === 'Practice')
  ) {
    return null;
  }
  return (
    <div className="topbar" data-testid="topbar">
      <div className="topbar-left">
        <div className="topbar-slot" id="topbar-slot" />
        {location && (
          <div className="topbar-title" title={location.title}>
            <Icon name={location.icon} size={16} />
            <span className="label">{location.label}</span>
          </div>
        )}
      </div>
      <div className="topbar-end">
        {/* An open chat's own buttons (Changes, Files, Device, Open folder, more). */}
        <div className="topbar-actions" id="topbar-actions" />
        {end}
      </div>
    </div>
  );
}

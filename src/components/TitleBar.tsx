import type { ReactNode } from 'react';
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
}

/** Back, forward and the sidebar switch: in the sidebar's toolbar, or the top bar while it's hidden. */
function NavButtons({ sidebarOpen, onToggleSidebar, canBack, canForward, onBack, onForward }: NavProps) {
  return (
    <>
      <button
        type="button"
        className="ghost icon-only"
        onClick={onBack}
        disabled={!canBack}
        aria-label="Back"
        title="Back (Alt+Left)"
        data-testid="nav-back"
      >
        <Icon name="chevronLeft" size={17} />
      </button>
      <button
        type="button"
        className="ghost icon-only"
        onClick={onForward}
        disabled={!canForward}
        aria-label="Forward"
        title="Forward (Alt+Right)"
        data-testid="nav-forward"
      >
        <Icon name="chevronRight" size={17} />
      </button>
      <button
        type="button"
        className="ghost icon-only"
        onClick={onToggleSidebar}
        aria-label={sidebarOpen ? 'Hide the sidebar' : 'Show the sidebar'}
        title={`${sidebarOpen ? 'Hide' : 'Show'} the sidebar (Ctrl+B)`}
        data-testid="toggle-sidebar"
      >
        <Icon name="sidebar" size={17} />
      </button>
    </>
  );
}

/**
 * The top of the sidebar, as in Claude's desktop app: the app, then the way into everything (Ctrl+K),
 * back and forward, and the sidebar switch. Windows draws the caption buttons over the top bar on
 * the right, in the colors set in electron/main.ts.
 */
export function SidebarTop(props: NavProps & { onOpenPalette(): void }) {
  return (
    <div className="sidebar-top" data-testid="titlebar">
      <div className="sidebar-brand">
        <BrandMark />
        <span>Nightport</span>
      </div>
      <button
        type="button"
        className="ghost icon-only"
        onClick={props.onOpenPalette}
        aria-label="Search chats and commands"
        aria-keyshortcuts="Control+K"
        title="Search chats and commands (Ctrl+K)"
        data-testid="open-palette"
      >
        <Icon name="search" size={17} />
      </button>
      {/* Hidden, the sidebar leaves these to the top bar, so there's one of each. */}
      {props.sidebarOpen && <NavButtons {...props} />}
    </div>
  );
}

/**
 * The page's top bar: an open chat puts its title and actions here (into #topbar-slot); other pages
 * show their name. While the sidebar is hidden, back, forward and the sidebar switch move here.
 */
export function TopBar({
  location,
  center,
  end,
  ...nav
}: NavProps & {
  location: Location | null;
  /** In the middle of the bar: the box that asks Nightport. */
  center?: ReactNode;
  end?: ReactNode;
}) {
  // Three parts: the page's own header on the left, the ask box in the middle, the rest on the
  // right. The sides share the room evenly, so the middle is the middle while both fit.
  return (
    <div className="topbar" data-testid="topbar">
      <div className="topbar-left">
        {!nav.sidebarOpen && (
          <div className="topbar-nav">
            <NavButtons {...nav} />
          </div>
        )}
        <div className="topbar-slot" id="topbar-slot" />
        {location && (
          <div className="topbar-title" title={location.title}>
            <Icon name={location.icon} size={16} />
            <span className="label">{location.label}</span>
          </div>
        )}
      </div>
      {center && <div className="topbar-center">{center}</div>}
      <div className="topbar-end">
        {/* An open chat's own buttons (Changes, Files, Device, Open folder, more). */}
        <div className="topbar-actions" id="topbar-actions" />
        {end}
      </div>
    </div>
  );
}

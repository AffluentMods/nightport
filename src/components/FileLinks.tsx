import { useCallback, useState, type MouseEvent, type ReactNode } from 'react';
import type { FilePreview, OpenedLink } from '../../electron/shared/types';
import { opensInApp } from '../../electron/shared/file-kinds';
import { api, unwrap } from '../api';
import { useNewest } from '../newest';
import { useContextMenu } from './ContextMenu';
import { FullView, fileName, fileSize } from './FilesPane';
import { Icon } from './Icon';
import type { MenuItem } from './Menu';
import {
  ChatHotlinkContext,
  LinkFromContext,
  LinkMenuContext,
  OpenLinkContext,
  type ChatHotlinkResolver,
  type LinkPlace,
} from './snippetContext';

/** For a full path, which needs no place to start from. */
const NOWHERE: LinkPlace = { chatId: null, from: null };

/** A folder link's right-click menu. */
export function folderMenuItems(path: string, open: () => void, onError: (message: string) => void): MenuItem[] {
  return [
    { id: 'open', label: 'Open folder', icon: 'folder', testId: 'link-folder-menu-open', run: open },
    {
      id: 'path',
      label: 'Copy path',
      icon: 'copy',
      testId: 'link-folder-menu-path',
      run: () =>
        void navigator.clipboard
          .writeText(path)
          .catch((e: unknown) => onError(e instanceof Error ? e.message : String(e))),
    },
  ];
}

/** Where a menu opens for a right-click, kept while main looks at what the link points to. */
export function menuPoint(e: MouseEvent): { x: number; y: number; from: HTMLElement } {
  e.preventDefault();
  e.stopPropagation();
  const from = e.currentTarget as HTMLElement;
  // The Menu key and Shift+F10 come with no pointer: under the link.
  const r = from.getBoundingClientRect();
  const pointer = e.clientX > 0 || e.clientY > 0;
  return { x: pointer ? e.clientX : r.left + 16, y: pointer ? e.clientY : r.bottom, from };
}

/** Every link in the app's own window: to a chat (`chat:12`), and to a file or folder. */
export function AppLinks({
  hotlinks,
  onError,
  children,
}: {
  hotlinks: ChatHotlinkResolver;
  onError(message: string): void;
  children: ReactNode;
}) {
  return (
    <ChatHotlinkContext.Provider value={hotlinks}>
      <FileLinks onError={onError}>{children}</FileLinks>
    </ChatHotlinkContext.Provider>
  );
}

/**
 * Makes every link to a file or folder in the window open: put once around the app (and Quick Ask).
 * A file shows full screen in Nightport, a folder opens in Explorer. A chat's own pane does it itself,
 * with its Files panel. Text that isn't in a chat pane says where it's from with LinkChatContext (its
 * project is where `src/x.ts` starts) or LinkFromContext (the file it's in).
 */
export function FileLinks({ onError, children }: { onError(message: string): void; children: ReactNode }) {
  const { openAt, menu } = useContextMenu();
  const [viewed, setViewed] = useState<{ path: string; preview: FilePreview } | null>(null);
  const report = useCallback((e: unknown) => onError(e instanceof Error ? e.message : String(e)), [onError]);
  const ask = useCallback(
    (target: string, place: LinkPlace, how: 'view' | 'look' | 'app' | 'reveal'): Promise<OpenedLink> =>
      unwrap(api.links.open({ target, ...place, how })),
    [],
  );
  const newest = useNewest();
  const view = useCallback(
    (target: string, place: LinkPlace) => {
      const still = newest();
      void ask(target, place, 'view')
        .then((r) => {
          if (r.kind === 'file' && r.preview && still()) setViewed({ path: r.path, preview: r.preview });
        })
        .catch(report);
    },
    [ask, newest, report],
  );
  const openMenu = useCallback(
    (e: MouseEvent, href: string, place: LinkPlace) => {
      const at = menuPoint(e);
      void ask(href, place, 'look')
        .then((r) => {
          const name = fileName(r.path);
          const again = (how: 'app' | 'reveal') => () => void ask(encodeURIComponent(r.path), place, how).catch(report);
          const items: MenuItem[] =
            r.kind === 'folder'
              ? folderMenuItems(r.path, () => view(encodeURIComponent(r.path), place), onError)
              : [
                  {
                    id: 'view',
                    label: 'Open in Nightport',
                    icon: 'eye',
                    run: () => view(encodeURIComponent(r.path), place),
                  },
                  {
                    id: 'path',
                    label: 'Copy path',
                    icon: 'copy',
                    run: () => void navigator.clipboard.writeText(r.path).catch(report),
                  },
                  ...(opensInApp(name)
                    ? [{ id: 'app', label: 'Open in its app', icon: 'external' as const, run: again('app') }]
                    : []),
                  { id: 'reveal', label: 'Show in folder', icon: 'folder', run: again('reveal') },
                ];
          openAt(at.x, at.y, `More for ${name}`, items, at.from);
        })
        .catch(report);
    },
    [ask, onError, openAt, report, view],
  );
  const close = useCallback(() => {
    newest();
    setViewed(null);
  }, [newest]);
  return (
    <OpenLinkContext.Provider value={view}>
      <LinkMenuContext.Provider value={openMenu}>
        {children}
        {viewed && (
          <LinkFromContext.Provider value={viewed.path}>
            <FullView
              key={viewed.path}
              name={fileName(viewed.path)}
              size={fileSize(viewed.preview.size)}
              preview={viewed.preview}
              onError={onError}
              onClose={close}
              actions={
                <>
                  {opensInApp(viewed.path) && (
                    <button
                      type="button"
                      className="ghost small"
                      onClick={() => void ask(encodeURIComponent(viewed.path), NOWHERE, 'app').catch(report)}
                      data-testid="link-file-open"
                    >
                      <Icon name="external" size={13} />
                      Open
                    </button>
                  )}
                  <button
                    type="button"
                    className="ghost small"
                    onClick={() => void ask(encodeURIComponent(viewed.path), NOWHERE, 'reveal').catch(report)}
                    data-testid="link-file-reveal"
                  >
                    <Icon name="folder" size={13} />
                    Show in folder
                  </button>
                </>
              }
            />
          </LinkFromContext.Provider>
        )}
        {menu}
      </LinkMenuContext.Provider>
    </OpenLinkContext.Provider>
  );
}

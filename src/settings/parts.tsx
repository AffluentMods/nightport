// What the pages of Settings share: what each page is given, a row that links can lead to, and where a popup goes.
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { createPortal, flushSync } from 'react-dom';
import type { ModelProfile } from '../../electron/shared/profiles';
import type { AppInfo, KeepAwakeStatus } from '../../electron/shared/types';
import type { ProfilesStoreValue } from '../public-ui/profilesStore';
import { Button, Row, type RowProps } from '../ui';
import type { SettingsLink, SettingsPageId } from './catalog';

export interface SettingsContext {
  store: ProfilesStoreValue;
  /** Nightport runs on this computer: false in a browser without it. */
  desktop: boolean;
  info: AppInfo | null;
  onError(message: string): void;
  /** Another page of Settings, at one part of it (a selector). */
  go(page: SettingsPageId, at?: string): void;
  /** A page of its own, or the list of shortcuts. */
  open(link: SettingsLink): void;
  /** One of my notes, in the editor. */
  editNote(path: string): void;
  /** Help, at a topic. */
  help(topic?: string): void;
  tour(): void;
  setUp(): void;
  startChat?(profile: ModelProfile): void;
  keepAwake: KeepAwakeStatus;
  toggleKeepAwake(): void;
}

export const wordsOf = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** A row with an id, so a link or the search can lead to it. */
export function Setting({ id, ...row }: RowProps & { id?: string }) {
  return (
    <div className="sp-setting" id={id}>
      <Row {...row} />
    </div>
  );
}

/** Sent to a folded row by a link or the search that leads into it (SettingsPage). */
export const UNFOLD = 'settings-unfold';

/** A row with more under it, which its button opens: the setting first, its details when I want them. */
export function FoldingRow({
  id,
  button = 'Set up',
  trailing,
  children,
  testId,
  ...row
}: RowProps & { id: string; button?: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const at = useRef<HTMLDivElement>(null);
  const body = useId();
  useEffect(() => {
    const el = at.current;
    // At once: whoever asked looks for its place right after.
    const unfold = () => flushSync(() => setOpen(true));
    el?.addEventListener(UNFOLD, unfold);
    return () => el?.removeEventListener(UNFOLD, unfold);
  }, []);
  return (
    <div className="sp-setting sp-folding" id={id} ref={at} data-testid={testId}>
      <Row
        {...row}
        trailing={
          <>
            {trailing}
            <Button
              size="sm"
              aria-expanded={open}
              aria-controls={body}
              aria-label={`${open ? 'Close' : button}: ${typeof row.title === 'string' ? row.title : ''}`}
              onClick={() => setOpen(!open)}
              testId={`${id}-open`}
            >
              {open ? 'Close' : button}
            </Button>
          </>
        }
      />
      <div className="sp-folded" id={body} hidden={!open}>
        {children}
      </div>
    </div>
  );
}

/** A popup stands over the whole window, whatever page opened it. */
export const Over = ({ children }: { children: ReactNode }) => createPortal(children, document.body);

/** In place of something only the computer can show or change, in a phone's browser. */
export function OnYourComputer({ what }: { what: string }) {
  return (
    <p className="sp-note" data-testid="settings-on-pc">
      {what} in Nightport on your computer.
    </p>
  );
}

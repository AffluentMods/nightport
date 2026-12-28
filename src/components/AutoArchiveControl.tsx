// Automatic archiving of quiet chats: shared state + UI used by Archived chats and Settings (Storage and backup).
import { useCallback, useEffect, useId, useState } from 'react';
import type { AutoArchivedItem, AutoArchiveInfo } from '../../electron/shared/types';
import { api, unwrap } from '../api';
import { useRedactor } from '../recording';
import { isRemote } from '../remote/bridge';
import { Icon, MODEL_NAMES, ModelDot } from './Icon';
import { Select } from './Select';
import { SettingRow, SettingsGroup } from './SettingsKit';

const DAY_CHOICES = [7, 14, 30, 60, 90] as const;
const PREVIEW_LIMIT = 5;

const when = (isoTime: string) => {
  const normalized = /[TZ]/.test(isoTime) ? isoTime : `${isoTime.replace(' ', 'T')}Z`;
  const d = new Date(normalized);
  if (Number.isNaN(d.getTime())) return isoTime;
  return d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
};

export interface AutoArchiveController {
  info: AutoArchiveInfo | null;
  busy: boolean;
  said: string | null;
  reload(): void;
  setEnabled(enabled: boolean): void;
  setDays(days: number): void;
  runNow(): void;
  restore(item: AutoArchivedItem, onRestored?: (projectId: number, chatId: number) => void): void;
  dismissAll(): void;
}

export function useAutoArchive({
  onArchived,
  onError,
}: {
  onArchived?(): void;
  onError(message: string): void;
}): AutoArchiveController {
  const [info, setInfo] = useState<AutoArchiveInfo | null>(null);
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<string | null>(null);

  const report = useCallback((e: unknown) => onError(e instanceof Error ? e.message : String(e)), [onError]);

  const reload = useCallback(() => {
    if (isRemote) return;
    void unwrap(api.chats.autoArchive()).then(setInfo).catch(report);
  }, [report]);

  useEffect(() => {
    reload();
  }, [reload]);

  const setEnabled = useCallback(
    (enabled: boolean) => {
      setSaid(null);
      void unwrap(api.chats.setAutoArchive({ enabled })).then(setInfo).catch(report);
    },
    [report],
  );

  const setDays = useCallback(
    (days: number) => {
      setSaid(null);
      void unwrap(api.chats.setAutoArchive({ days })).then(setInfo).catch(report);
    },
    [report],
  );

  const runNow = useCallback(() => {
    setBusy(true);
    setSaid(null);
    void unwrap(api.chats.runAutoArchive())
      .then((res) => {
        setInfo(res.info);
        if (res.archived.length > 0) {
          setSaid(
            res.archived.length === 1
              ? `Archived 1 quiet chat: ${res.archived[0]!.title}.`
              : `Archived ${res.archived.length} quiet chats.`,
          );
          onArchived?.();
        } else {
          const days = res.info.days;
          setSaid(`No eligible chat has been quiet for ${days} ${days === 1 ? 'day' : 'days'}.`);
        }
      })
      .catch(report)
      .finally(() => setBusy(false));
  }, [onArchived, report]);

  const restore = useCallback(
    (item: AutoArchivedItem, onRestored?: (projectId: number, chatId: number) => void) => {
      setBusy(true);
      void unwrap(api.chats.restore({ id: item.chatId }))
        .then(() => {
          setSaid(`Brought "${item.title}" back to your sidebar.`);
          if (onRestored) onRestored(item.projectId, item.chatId);
          else reload();
        })
        .catch(report)
        .finally(() => setBusy(false));
    },
    [reload, report],
  );

  const dismissAll = useCallback(() => {
    void unwrap(api.chats.dismissAutoArchived({})).then(setInfo).catch(report);
  }, [report]);

  return { info, busy, said, reload, setEnabled, setDays, runNow, restore, dismissAll };
}

export function AutoArchivedList({
  ctrl,
  onRestored,
}: {
  ctrl: AutoArchiveController;
  onRestored?(projectId: number, chatId: number): void;
}) {
  const rec = useRedactor();
  const [expanded, setExpanded] = useState(false);
  const items = ctrl.info?.recent ?? [];
  const hasMore = items.length > PREVIEW_LIMIT;
  const visible = expanded || !hasMore ? items : items.slice(0, PREVIEW_LIMIT);

  useEffect(() => {
    if (!hasMore && expanded) setExpanded(false);
  }, [hasMore, expanded]);

  if (isRemote || !ctrl.info || items.length === 0) return null;
  return (
    <SettingsGroup
      title="Archived automatically"
      testId="auto-archived-list"
      description="Chats Nightport put away on its own. Nothing is lost, and you can bring any of them back."
      actions={
        <button
          type="button"
          className="ghost small"
          disabled={ctrl.busy}
          onClick={ctrl.dismissAll}
          data-testid="auto-archived-dismiss"
        >
          Hide list
        </button>
      }
    >
      {visible.map((item) => (
        <SettingRow
          key={item.chatId}
          testId={`auto-archived-${item.chatId}`}
          label={
            <span className="auto-archived-name">
              <ModelDot provider={item.provider} account={item.claudeAccount} />
              <span>{rec.name(item.title)}</span>
            </span>
          }
          hint={`${rec.name(item.projectName)}, ${MODEL_NAMES[item.provider]}, archived ${when(item.archivedAt)}`}
        >
          <button
            type="button"
            className="secondary small"
            disabled={ctrl.busy}
            onClick={() => ctrl.restore(item, onRestored)}
            data-testid={`auto-archived-restore-${item.chatId}`}
          >
            <Icon name="refresh" size={13} />
            Bring back
          </button>
        </SettingRow>
      ))}
      {hasMore && (
        <SettingRow
          label={expanded ? `Showing all ${items.length} chats.` : `Showing ${PREVIEW_LIMIT} of ${items.length} chats.`}
        >
          <button
            type="button"
            className="ghost small"
            onClick={() => setExpanded((v) => !v)}
            data-testid="auto-archived-show-all"
          >
            {expanded ? 'Show fewer' : 'Show all'}
          </button>
        </SettingRow>
      )}
    </SettingsGroup>
  );
}

export function AutoArchiveSettingsCard({ ctrl, id }: { ctrl: AutoArchiveController; id?: string }) {
  const switchId = useId();
  const daysId = useId();
  if (isRemote || !ctrl.info) return null;
  const { info } = ctrl;
  const choices = (DAY_CHOICES as readonly number[]).includes(info.days)
    ? [...DAY_CHOICES]
    : [...DAY_CHOICES, info.days].sort((a, b) => a - b);
  return (
    <SettingsGroup
      title="Quiet chats"
      id={id}
      testId="auto-archive-section"
      description="Moves inactive chats to Archived chats. Starred, active, waiting, queued, scheduled, and unmerged or unsaved chats stay untouched."
    >
      <SettingRow
        label="Archive quiet chats automatically"
        htmlFor={switchId}
        hint="Off by default. Checks when Nightport starts and once a day."
      >
        <input
          id={switchId}
          type="checkbox"
          role="switch"
          className="switch"
          checked={info.enabled}
          onChange={(e) => ctrl.setEnabled(e.target.checked)}
          data-testid="auto-archive-toggle"
        />
      </SettingRow>
      <SettingRow
        label="Quiet for"
        htmlFor={daysId}
        hint="How long a chat goes without a message or being opened before it is archived."
      >
        <Select
          id={daysId}
          value={String(info.days)}
          onChange={(e) => ctrl.setDays(Number(e.target.value))}
          data-testid="auto-archive-days"
        >
          {choices.map((d) => (
            <option key={d} value={String(d)}>
              {d === 30 ? '30 days (suggested)' : `${d} ${d === 1 ? 'day' : 'days'}`}
            </option>
          ))}
        </Select>
      </SettingRow>
      <SettingRow
        label="Check now"
        hint={
          <span data-testid="auto-archive-status" aria-live="polite">
            {ctrl.said ??
              (info.recent.length > 0
                ? `${info.recent.length} ${info.recent.length === 1 ? 'chat' : 'chats'} archived automatically.`
                : 'No chat has been archived automatically yet.')}
          </span>
        }
      >
        <button
          type="button"
          className="secondary"
          disabled={ctrl.busy}
          onClick={ctrl.runNow}
          data-testid="auto-archive-run"
        >
          {ctrl.busy ? 'Checking...' : 'Archive quiet chats now'}
        </button>
      </SettingRow>
    </SettingsGroup>
  );
}

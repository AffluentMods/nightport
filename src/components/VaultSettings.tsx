import { useEffect, useState } from 'react';
import type { Result, WorkingCleanupInfo } from '../../electron/shared/types';
import { api, unwrap } from '../api';
import { isRemote } from '../remote/bridge';
import { useVaultInfo } from '../vault';
import { useRedactor } from '../recording';
import { Icon } from './Icon';
import { useLoadingPhase } from './loadingPhase';
import { SettingNote, SettingRow, SettingsGroup } from './SettingsKit';

/** Settings for the Nightport folder as a vault: Obsidian, memory, skills, the Claude desktop app. */
export function VaultSettings({
  onError,
  onEditNote,
}: {
  onError(message: string): void;
  /** Opens one of my notes in the editor. */
  onEditNote(path: string): void;
}) {
  // Starts at 1 so opening Settings always fetches fresh (a skill may have been added meanwhile).
  const [refresh] = useState(1);
  const info = useVaultInfo(refresh);
  const infoPhase = useLoadingPhase(!info);
  const [copied, setCopied] = useState(false);
  const r = useRedactor();
  const report = (e: unknown) => onError(e instanceof Error ? e.message : String(e));

  return (
    <>
      <SettingsGroup
        title="Folder"
        description="Each chat has a folder here with its transcript, your notes on it, the files you attach and what the models make. Everything in it opens, and your own notes edit, right here in Nightport."
      >
        <SettingRow
          label={
            <span className="mono" title={info ? r.path(info.root) : undefined} aria-busy={!info || undefined}>
              {info ? r.path(info.root) : infoPhase === 'loader' ? 'Loading...' : ''}
            </span>
          }
          hint={
            info && (
              <span data-testid="vault-indexed">
                {info.indexed} note{info.indexed === 1 ? '' : 's'} in search. Models search them with search_vault and
                read them with read_note, and never write notes: what they make goes in a chat's artifacts. The
                .obsidian folder is never searched or shown to a model.
              </span>
            )
          }
        >
          <button
            type="button"
            className="secondary"
            onClick={() => void unwrap(api.app.openFolder()).catch(report)}
            data-testid="open-switchboard-folder"
          >
            <Icon name="folder" size={14} />
            Open folder
          </button>
        </SettingRow>
      </SettingsGroup>

      {/* Kept on the PC, which doesn't tell a phone about it. */}
      {!isRemote && <WorkingCleanup onError={onError} />}

      <SettingsGroup
        title="Memory every model reads"
        description="Every chat starts with these two files: Claude in its instructions, Codex and Gemini before your first message, Ollama in its system message. Edit them here, or ask any chat to change them; the version before each change is kept."
      >
        <SettingRow label="About me" hint="Who you are and how you like to work.">
          <button
            type="button"
            className="secondary"
            onClick={() => onEditNote('memory/about-me.md')}
            data-testid="edit-about-me"
          >
            <Icon name="notes" size={14} />
            Edit about me
          </button>
        </SettingRow>
        <SettingRow label="My rules" hint="What every model must and must not do.">
          <button
            type="button"
            className="secondary"
            onClick={() => onEditNote('memory/rules.md')}
            data-testid="edit-rules"
          >
            <Icon name="notes" size={14} />
            Edit my rules
          </button>
        </SettingRow>
      </SettingsGroup>

      <SettingsGroup
        title="Claude desktop app"
        description={
          <>
            Lets the Claude desktop app search your notes and save research back. Copy the setup, then paste it in
            Claude desktop: Settings, Developer, Edit Config, and restart it.
            {info &&
              !info.claudeDesktop &&
              " The app isn't installed on this PC; research opens claude.ai in your browser."}
          </>
        }
        actions={
          info?.desktopConfig && (
            <button
              type="button"
              className="secondary small"
              onClick={() =>
                void navigator.clipboard.writeText(info.desktopConfig!).then(() => {
                  setCopied(true);
                  setTimeout(() => setCopied(false), 1500);
                })
              }
            >
              <Icon name={copied ? 'check' : 'copy'} size={13} />
              {copied ? 'Copied' : 'Copy setup'}
            </button>
          )
        }
      >
        {info?.desktopConfig ? (
          <details className="set-details desktop-config-fold">
            <summary>See the setup text</summary>
            <pre className="tool-io set-code recording-cover" data-testid="desktop-config">
              {info.desktopConfig}
            </pre>
          </details>
        ) : (
          info && <SettingNote>Node.js wasn't found on PATH, and the server runs under it.</SettingNote>
        )}
      </SettingsGroup>
    </>
  );
}

/** Folders in the vault no model searches or reads (Phase 10.6). My own search still finds them. */
export function ExcludedFolders({ onError }: { onError(message: string): void }) {
  const [text, setText] = useState<string | null>(null);
  const [saved, setSaved] = useState<string[]>([]);
  useEffect(() => {
    unwrap(api.settings.get())
      .then((s) => {
        setSaved(s.vaultExcluded);
        setText(s.vaultExcluded.join(', '));
      })
      .catch((e: unknown) => onError(e instanceof Error ? e.message : String(e)));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  if (text === null) return null;
  const save = () => {
    const folders = text
      .split(',')
      .map((f) => f.trim())
      .filter(Boolean);
    unwrap(api.settings.setVaultExcluded({ folders }))
      .then((list) => {
        setSaved(list);
        setText(list.join(', '));
      })
      .catch((e: unknown) => onError(e instanceof Error ? e.message : String(e)));
  };
  return (
    <SettingsGroup
      title="Folders models can't see"
      description="No model finds anything in these folders with search_vault, read_note or the Brain, and Claude gets a rule against reading them. Your own search in Nightport still does."
    >
      <SettingRow label="Folders" hint="Separate folders with commas." htmlFor="vault-excluded-input">
        <input
          id="vault-excluded-input"
          className="text-input"
          value={text}
          onChange={(e) => setText(e.target.value)}
          aria-label="Folders models can't see"
          data-testid="vault-excluded"
        />
        <button
          type="button"
          className="secondary"
          disabled={text === saved.join(', ')}
          onClick={save}
          data-testid="vault-excluded-save"
        >
          Save
        </button>
      </SettingRow>
    </SettingsGroup>
  );
}

const files = (n: number) => `${n} file${n === 1 ? '' : 's'}`;
const chats = (n: number) => `${n} chat${n === 1 ? '' : 's'}`;

/**
 * Old working files out of the way: what I attached and what a chat made move to the vault's .trash
 * once the chat has gone untouched for a month. Nothing is deleted, and Undo puts the last batch back.
 */
function WorkingCleanup({ onError }: { onError(message: string): void }) {
  const [info, setInfo] = useState<WorkingCleanupInfo | null>(null);
  const [said, setSaid] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const report = (e: unknown) => onError(e instanceof Error ? e.message : String(e));
  useEffect(() => {
    unwrap(api.vault.cleanupInfo()).then(setInfo).catch(report);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  if (!info) return null;
  const run = <T extends { info: WorkingCleanupInfo }>(p: Promise<Result<T>>, words: (r: T) => string) => {
    setBusy(true);
    unwrap(p)
      .then((r) => {
        setInfo(r.info);
        setSaid(words(r));
      })
      .catch(report)
      .finally(() => setBusy(false));
  };
  const last = info.last;
  return (
    <SettingsGroup
      title="Old working files"
      description={`Files you attach and what a chat makes are often only good for that chat. When a chat goes ${info.keepDays} days without a message or being opened, its files and artifacts move to the .trash folder in your Nightport folder. Its transcript and notes stay. Nothing is deleted, and you can put the last batch back.`}
    >
      <SettingRow
        label="Move old working files to the trash"
        htmlFor="working-cleanup"
        hint="Checks when Nightport starts and once a day."
      >
        <input
          id="working-cleanup"
          type="checkbox"
          role="switch"
          className="switch"
          checked={info.enabled}
          onChange={(e) =>
            unwrap(api.vault.setCleanup({ enabled: e.target.checked }))
              .then(setInfo)
              .catch(report)
          }
          data-testid="working-cleanup"
        />
      </SettingRow>
      <SettingRow
        label="Last cleanup"
        hint={
          <span data-testid="working-cleanup-status" aria-live="polite">
            {said ??
              (last
                ? `${files(last.files)} from ${chats(last.chats)} moved on ${new Date(last.at).toLocaleDateString(undefined, { month: 'long', day: 'numeric' })}.`
                : 'Nothing is in the trash from a cleanup.')}
          </span>
        }
      >
        <button
          type="button"
          className="secondary"
          disabled={busy}
          onClick={() =>
            run(api.vault.cleanupNow(), (r) =>
              r.files
                ? `Moved ${files(r.files)} from ${chats(r.chats)} to the trash.`
                : `No chat has gone ${info.keepDays} days with files in it.`,
            )
          }
          data-testid="working-cleanup-now"
        >
          Clean up now
        </button>
        {last && (
          <button
            type="button"
            className="secondary"
            disabled={busy}
            onClick={() =>
              run(api.vault.undoCleanup(), (r) =>
                r.kept
                  ? `Put back ${files(r.restored)}. ${files(r.kept)} stayed in the trash because a new file has the same name.`
                  : `Put back ${files(r.restored)}.`,
              )
            }
            data-testid="working-cleanup-undo"
          >
            Undo last cleanup
          </button>
        )}
      </SettingRow>
    </SettingsGroup>
  );
}

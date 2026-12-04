import { useEffect, useState } from 'react';
import { api, unwrap } from '../api';
import { useVaultInfo } from '../vault';
import { Icon } from './Icon';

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
  const [refresh, setRefresh] = useState(1);
  const info = useVaultInfo(refresh);
  const [copied, setCopied] = useState(false);
  const report = (e: unknown) => onError(e instanceof Error ? e.message : String(e));

  return (
    <>
      <h2>Nightport folder</h2>
      <p className="muted">
        Each chat has a folder here with its transcript, your notes on it, the files you attach and what the models
        make. Everything in it opens, and your own notes edit, right here in Nightport.
      </p>
      <div className="folder-row">
        <span className="mono label" title={info?.root}>
          {info?.root ?? 'Loading...'}
        </span>
        <button
          type="button"
          className="secondary"
          onClick={() => void unwrap(api.app.openFolder()).catch(report)}
          data-testid="open-switchboard-folder"
        >
          <Icon name="folder" size={14} />
          Open folder
        </button>
      </div>
      {info && (
        <p className="small-label" data-testid="vault-indexed">
          {info.indexed} note{info.indexed === 1 ? '' : 's'} in search. Models search them with search_vault and read
          them with read_note, and never write notes: what they make goes in a chat's artifacts. The .obsidian folder is
          never searched or shown to a model.
        </p>
      )}

      <h3>Memory every model reads</h3>
      <p className="muted">
        Every chat starts with these two files: Claude in its instructions, Codex and Gemini before your first message,
        Ollama in its system message. Edit them here, or ask any chat to change them (or to make you a skill); the
        version before each change is kept.
      </p>
      <div className="row-actions">
        <button
          type="button"
          className="secondary"
          onClick={() => onEditNote('memory/about-me.md')}
          data-testid="edit-about-me"
        >
          <Icon name="notes" size={14} />
          Edit about me
        </button>
        <button
          type="button"
          className="secondary"
          onClick={() => onEditNote('memory/rules.md')}
          data-testid="edit-rules"
        >
          <Icon name="notes" size={14} />
          Edit my rules
        </button>
      </div>

      <h3>Skills</h3>
      <p className="muted">
        A folder in <span className="mono">skills</span> with a SKILL.md is a Claude skill, loaded in every new Claude
        chat. Codex and Gemini only load skills from their own folders, so they get the list and read a SKILL.md when a
        task matches.
      </p>
      {info && info.skills.length > 0 ? (
        <ul className="skill-list" data-testid="skill-list">
          {info.skills.map((s) => (
            <li key={s.folder}>
              <span className="mono">{s.name}</span>
              {s.description && <span className="muted">{s.description}</span>}
            </li>
          ))}
        </ul>
      ) : (
        <p className="small-label" data-testid="skill-list-empty">
          No skills yet.
        </p>
      )}
      <div className="row-actions">
        <button
          type="button"
          className="secondary"
          onClick={() => void unwrap(api.vault.openSkillsFolder()).catch(report)}
        >
          <Icon name="folder" size={14} />
          Open skills folder
        </button>
        <button type="button" className="secondary" onClick={() => setRefresh((n) => n + 1)}>
          <Icon name="refresh" size={14} />
          Check again
        </button>
      </div>

      <h3>Claude desktop app</h3>
      <p className="muted">
        Research runs in the Claude desktop app. Add Nightport to its MCP settings (Settings, Developer, Edit Config,
        then restart it) so it can search the vault and save research back with save_research.
        {info &&
          !info.claudeDesktop &&
          " The app isn't installed on this PC; research opens claude.ai in your browser."}
      </p>
      {info?.desktopConfig ? (
        <div className="config-block">
          <pre className="tool-io" data-testid="desktop-config">
            {info.desktopConfig}
          </pre>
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
            {copied ? 'Copied' : 'Copy'}
          </button>
        </div>
      ) : (
        info && <p className="small-label">Node.js wasn't found on PATH, and the server runs under it.</p>
      )}

      <ExcludedFolders onError={onError} />
    </>
  );
}

/** Folders in the vault no model searches or reads (Phase 10.6). My own search still finds them. */
function ExcludedFolders({ onError }: { onError(message: string): void }) {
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
    <>
      <h3>Folders models can't see</h3>
      <p className="muted">
        No model finds anything in these folders with search_vault or read_note, and Claude gets a rule against reading
        them. Your own search in Nightport still does. Separate folders with commas.
      </p>
      <div className="folder-row">
        <input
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
      </div>
    </>
  );
}

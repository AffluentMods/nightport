// Settings, Privacy: what stays hidden, what an AI may read, and what I allowed for good.
import { useEffect, useRef, useState } from 'react';
import type { AppSettings, ClosedFolder } from '../../../electron/shared/types';
import { api, unwrap } from '../../api';
import { useRecording, useRedactor } from '../../recording';
import { Button, Card, Fold, Section, Tag, TextArea, TextInput } from '../../ui';
import { Over, Setting, wordsOf, type SettingsContext } from '../parts';
import { RecordingDialog } from '../popups/RecordingDialog';
import { Head } from './Head';

export function PrivacyPage({ desktop, onError }: SettingsContext) {
  const { state: recording, set: setRecording } = useRecording();
  const [hiding, setHiding] = useState(false);
  const [settings, setSettings] = useState<AppSettings | null>(null);
  useEffect(() => {
    if (!desktop) return;
    unwrap(api.settings.get())
      .then(setSettings)
      .catch((e: unknown) => onError(wordsOf(e)));
  }, [desktop, onError]);

  return (
    <div className="sp-parts" data-testid="safety-section">
      <Head title="Privacy" sub="Your chats and files stay on this computer. Only what an AI reads goes to that AI." />
      <Card>
        <Setting
          id="settings-recording"
          icon="eye"
          title="Hide names while I share my screen"
          subtitle="Shows made-up names for projects, people and folders"
          trailing={
            <>
              {recording.on && <Tag tone="ok">On</Tag>}
              <Button
                size="sm"
                onClick={() => {
                  setHiding(true);
                  if (!recording.on) setRecording({ on: true }).catch((e: unknown) => onError(wordsOf(e)));
                }}
                aria-label={recording.on ? 'Change how names are hidden' : 'Turn on hiding names'}
                testId="recording-open"
              >
                {recording.on ? 'Change' : 'Turn on'}
              </Button>
            </>
          }
        />
        <Setting
          id="settings-safety"
          icon="shield"
          title="Passwords and keys"
          subtitle="Claude and Gemini are told to leave .env files and keys alone. ChatGPT can still read them, and so can a command an AI runs. Keep them outside the folder"
          trailing={<Tag tone="warn">On for 2 of 3</Tag>}
        />
        <Setting
          id="set-project-tools"
          icon="bolt"
          title="What AIs on a key may read"
          subtitle="Only the files in the chat's project, never one outside it, and never .env files, keys or tokens. They can not write a file or run a command"
          trailing={<Tag tone="ok">Always on</Tag>}
        />
        {settings && (
          <>
            <Allowed settings={settings} onChange={setSettings} onError={onError} />
            <ClosedFolders folders={settings.closedFolders} />
          </>
        )}
      </Card>
      {settings ? (
        <Rules settings={settings} />
      ) : (
        !desktop && <p className="sp-note">The rest is set in Nightport on your computer.</p>
      )}
      {hiding && (
        <Over>
          <RecordingDialog onError={onError} onClose={() => setHiding(false)} />
        </Over>
      )}
    </div>
  );
}

/** What "Always allow" on a card wrote down: each can be taken back. */
function Allowed({
  settings,
  onChange,
  onError,
}: {
  settings: AppSettings;
  onChange(next: AppSettings): void;
  onError(message: string): void;
}) {
  const r = useRedactor();
  const files = settings.alwaysAllowedFiles;
  const askAgain = (file: string) =>
    unwrap(api.settings.setAlwaysAllowedFiles({ files: files.filter((f) => f !== file) }))
      .then((next) => onChange({ ...settings, alwaysAllowedFiles: next.files }))
      .catch((e: unknown) => onError(wordsOf(e)));
  return (
    <div id="set-allowed" className="sp-setting">
      <Setting
        icon="check"
        title="Always allowed"
        subtitle={
          files.length ? (
            'Any chat may read or change these without asking'
          ) : (
            <span data-testid="always-allowed-empty">
              Nothing yet. What you allow for good is listed here, and ends here
            </span>
          )
        }
      />
      {files.length > 0 && (
        <ul className="sp-items" data-testid="always-allowed">
          {files.map((f) => (
            <li key={f}>
              <span className="mono">{r.path(f)}</span>
              <Button
                kind="quiet"
                size="sm"
                onClick={() => void askAgain(f)}
                aria-label={`Ask again before using ${r.path(f)}`}
              >
                Ask again
              </Button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

const CLOSED_WORDS: Record<Exclude<ClosedFolder['state'], 'closed'>, string> = {
  outside: 'This does nothing: it is outside your Nightport folder',
  missing: 'This does nothing now: your Nightport folder has no folder with this name. If you make one, it is closed',
  'search-only': "Only kept out of Nightport's own search: a rule for the AIs can not hold a name with brackets",
};

/** Folders AIs are kept out of. The words say for whom that holds: a command an AI runs can still open them. */
function ClosedFolders({ folders: first }: { folders: ClosedFolder[] }) {
  const r = useRedactor();
  const [folders, setFolders] = useState(first);
  const [adding, setAdding] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const add = useRef<HTMLDivElement>(null);
  const back = useRef(false);
  // The form goes away: the keyboard is where it was before, not at the top of the page.
  useEffect(() => {
    if (adding !== null || !back.current) return;
    back.current = false;
    add.current?.querySelector<HTMLButtonElement>('button')?.focus();
  }, [adding]);
  const close = () => {
    back.current = true;
    setAdding(null);
    setProblem(null);
  };
  const keep = async (work: () => Promise<ClosedFolder[] | null>) => {
    if (busy) return;
    setBusy(true);
    setProblem(null);
    try {
      const saved = await work();
      if (!saved) return;
      setFolders(saved);
      if (adding !== null) close();
    } catch (e) {
      setProblem(wordsOf(e));
    } finally {
      setBusy(false);
    }
  };
  const save = (next: string[]) => keep(() => unwrap(api.settings.setVaultExcluded({ folders: next })));
  const names = folders.map((f) => f.folder);
  return (
    <div id="set-closed-folders" className="sp-setting">
      <div ref={add}>
        <Setting
          icon="folder"
          title="Closed folders"
          subtitle="Folders in your Nightport folder that AIs are kept out of. Nightport's search finds nothing in them, and Claude, Gemini and AIs on a key may not read them. ChatGPT still can, and so can a command an AI runs"
          trailing={
            adding === null && (
              <Button size="sm" onClick={() => setAdding('')} testId="closed-folder-add">
                Add a folder
              </Button>
            )
          }
        />
      </div>
      {folders.length > 0 && (
        <ul className="sp-items" data-testid="vault-excluded">
          {folders.map(({ folder, state }) => (
            <li key={folder} data-state={state}>
              <span className="sp-item-words">
                <span className="mono">{r.path(folder)}</span>
                {state !== 'closed' && <small>{CLOSED_WORDS[state]}</small>}
              </span>
              <Button
                kind="quiet"
                size="sm"
                disabled={busy}
                onClick={() => void save(names.filter((x) => x !== folder))}
                aria-label={state === 'closed' ? `Open ${r.path(folder)} to AIs again` : `Remove ${r.path(folder)}`}
              >
                Remove
              </Button>
            </li>
          ))}
        </ul>
      )}
      {adding !== null && (
        <form
          className="sp-inline"
          onSubmit={(e) => {
            e.preventDefault();
            if (adding.trim()) void save([...names, adding.trim()]);
          }}
        >
          <TextInput
            autoFocus
            value={adding}
            onChange={(e) => {
              setAdding(e.target.value);
              setProblem(null);
            }}
            onKeyDown={(e) => {
              if (e.key !== 'Escape') return;
              e.preventDefault();
              e.stopPropagation();
              close();
            }}
            aria-label="Name of a folder in your Nightport folder"
            aria-describedby={problem ? 'closed-folder-problem' : undefined}
            placeholder="Journal"
            testId="closed-folder-name"
          />
          <Button
            disabled={busy}
            onClick={() => void keep(() => unwrap(api.settings.chooseVaultExcluded()))}
            testId="closed-folder-choose"
          >
            Choose
          </Button>
          <Button kind="quiet" onClick={close}>
            Cancel
          </Button>
          <Button kind="main" type="submit" disabled={busy || !adding.trim()} testId="closed-folder-save">
            Add
          </Button>
        </form>
      )}
      {problem && (
        <p className="sp-problem" role="alert" id="closed-folder-problem" data-testid="closed-folder-problem">
          {problem}
        </p>
      )}
    </div>
  );
}

function Rules({ settings }: { settings: AppSettings }) {
  const [text, setText] = useState(settings.denyRules.join('\n'));
  const [said, setSaid] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const save = () =>
    unwrap(api.settings.setDenyRules({ rules: text.split('\n') }))
      .then((r) => {
        setText(r.rules.join('\n'));
        setProblem(null);
        setSaid(`Saved ${r.rules.length} rules. They count from the next message in every chat.`);
      })
      .catch((e: unknown) => {
        setSaid(null);
        setProblem(wordsOf(e));
      });
  return (
    <div id="set-rules">
      <Section title="For people who write rules">
        <Fold summary="Things Claude may never do" testId="deny-rules-fold">
          <p className="sp-note">
            One rule on each line, the way Claude Code writes them: <code>Read(**/.env)</code> or{' '}
            <code>Bash(rm *)</code>. Claude can not use a tool a rule names, also when it works by itself.
          </p>
          <TextArea
            className="mono recording-cover"
            value={text}
            rows={Math.min(16, Math.max(6, text.split('\n').length + 1))}
            spellCheck={false}
            onChange={(e) => {
              setText(e.target.value);
              setSaid(null);
              setProblem(null);
            }}
            aria-label="Things Claude may never do"
            aria-describedby={problem ? 'deny-rules-problem' : undefined}
            testId="deny-rules"
          />
          {problem && (
            <p className="sp-problem" role="alert" id="deny-rules-problem" data-testid="deny-rules-problem">
              {problem}
            </p>
          )}
          <div className="sp-buttons">
            <Button kind="main" size="sm" onClick={() => void save()} testId="save-rules">
              Save rules
            </Button>
            <Button
              size="sm"
              onClick={() => {
                setText(settings.defaultDenyRules.join('\n'));
                setSaid(null);
                setProblem(null);
              }}
            >
              Put the first ones back
            </Button>
            {said && (
              <span role="status" data-testid="rules-saved">
                {said}
              </span>
            )}
          </div>
        </Fold>
        {settings.fixedDenyRules.length > 0 && (
          <Fold summary={`Always on: ${settings.fixedDenyRules.length} rules for the Nightport folder`}>
            <p className="sp-note">
              Claude can&apos;t read .obsidian (Obsidian plugins keep keys there) or write notes, the library or
              research. It may change what every AI knows about you and your rules only after you OK each change on a
              card, in every mode (the version before is kept in .history). In a chat folder it writes only in
              artifacts.
            </p>
            <pre className="sp-read recording-cover" data-testid="fixed-rules">
              {settings.fixedDenyRules.join('\n')}
            </pre>
          </Fold>
        )}
      </Section>
    </div>
  );
}

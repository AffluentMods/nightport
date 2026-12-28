// Making or changing a schedule: what to do, which AI and repo, how often. A schedule is a chat
// that gets these instructions on its cadence, so each run sees the ones before.
import { useEffect, useRef, useState } from 'react';
import { confirmDiscard } from './ConfirmDialog';
import type { ClaudeAccount, Project, ProjectFolder, Schedule, ScheduleCadence } from '../../electron/shared/types';
import { api, unwrap } from '../api';
import { useRedactor } from '../recording';
import { Icon, ModelIcon } from './Icon';
import { Select } from './Select';

type Provider = 'claude' | 'codex' | 'gemini';
const AI: { id: Provider; name: string }[] = [
  { id: 'claude', name: 'Claude' },
  { id: 'codex', name: 'ChatGPT (Codex)' },
  { id: 'gemini', name: 'Gemini' },
];
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

interface Props {
  projects: Project[];
  folders: ProjectFolder[];
  /** Where it goes, and the repo to start with (the folder's most used). */
  folderId: number | null;
  projectId: number | null;
  /** Changing one: its schedule. */
  editing?: Schedule | null;
  /** A new one started from a quick-start: its name, instructions and timing to edit before saving. */
  preset?: SchedulePreset | null;
  onDone(s: Schedule): void;
  onClose(): void;
  onError(message: string): void;
}

export interface SchedulePreset {
  name: string;
  prompt: string;
  cadence: ScheduleCadence;
}

const pad = (n: number) => String(n).padStart(2, '0');

export function ScheduleDialog({
  projects,
  folders,
  folderId,
  projectId,
  editing,
  preset,
  onDone,
  onClose,
  onError,
}: Props) {
  const rec = useRedactor();
  const [name, setName] = useState(editing?.name ?? preset?.name ?? '');
  const [prompt, setPrompt] = useState(editing?.prompt ?? preset?.prompt ?? '');
  const [provider, setProvider] = useState<Provider>('claude');
  const [accounts, setAccounts] = useState<ClaudeAccount[]>([]);
  const [account, setAccount] = useState<string | null>(null);
  const [project, setProject] = useState<number | null>(projectId ?? projects[0]?.id ?? null);
  const [folder, setFolder] = useState<number | null>(folderId);
  const [cadence, setCadence] = useState<ScheduleCadence>(
    editing?.cadence ?? preset?.cadence ?? { every: 'month', hour: 9, minute: 0, day: 1, weekday: 1 },
  );
  const [saving, setSaving] = useState(false);
  // A schedule's name is its chat's title: while recording mode is on the box shows a stand-in and is locked.
  const lockedName = rec.on && Boolean(editing);

  /** Escape or a click outside: asks first when the instructions were changed. */
  const written = useRef(prompt);
  const leave = () => {
    if (prompt.trim() === written.current.trim()) onClose();
    else void confirmDiscard('this schedule').then((ok) => ok && onClose());
  };

  useEffect(() => {
    if (editing) return;
    void unwrap(api.claudeAccounts.list({ status: false }))
      .then((list) => setAccounts(list))
      .catch(() => setAccounts([]));
  }, [editing]);

  useEffect(() => {
    const esc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || document.querySelector('[data-testid="confirm-dialog"]')) return;
      e.preventDefault();
      leave();
    };
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  });

  const save = async () => {
    if (!name.trim() || !prompt.trim() || (!editing && project === null)) return;
    setSaving(true);
    try {
      const s = editing
        ? await unwrap(api.schedules.update({ id: editing.id, name: name.trim(), prompt: prompt.trim(), cadence }))
        : await unwrap(
            api.schedules.create({
              name: name.trim(),
              prompt: prompt.trim(),
              provider,
              claudeAccount: provider === 'claude' ? account : null,
              projectId: project!,
              folderId: folder,
              cadence,
            }),
          );
      onDone(s);
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="dialog-scrim" role="presentation" onMouseDown={(e) => e.target === e.currentTarget && leave()}>
      <section
        className="schedule-dialog"
        role="dialog"
        aria-modal="true"
        aria-label={editing ? 'Change schedule' : 'New schedule'}
        data-testid="schedule-dialog"
      >
        <header>
          <Icon name="clock" size={16} />
          <h2>{editing ? 'Change schedule' : 'New schedule'}</h2>
          <span className="spacer" />
          <button type="button" className="ghost small icon-only" aria-label="Close" onClick={onClose}>
            <Icon name="x" size={14} />
          </button>
        </header>
        <p className="muted">
          A schedule is a chat that gets these instructions on its own, while Nightport is open; a run it missed while
          Nightport was closed happens when it opens. Each run sees what the last one found.
        </p>

        <label className="field">
          <span>Name</span>
          <input
            className="text-input"
            value={lockedName ? rec.name(name) : name}
            readOnly={lockedName}
            title={lockedName ? 'Turn off recording mode to rename' : undefined}
            onChange={(e) => {
              if (!lockedName) setName(e.target.value);
            }}
            placeholder="Fork check"
            autoFocus
            data-testid="schedule-name"
          />
        </label>
        <label className="field">
          <span>What to do each time</span>
          <textarea
            rows={5}
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            placeholder="Look at the repos I've forked on GitHub. For each, tell me what changed upstream since last time and whether any of it needs me."
            data-testid="schedule-prompt"
          />
        </label>

        {!editing && (
          <div className="field-row">
            <label className="field">
              <span>Who does it</span>
              <div className="seg" role="radiogroup" aria-label="Who does it">
                {AI.map((a) => (
                  <button
                    key={a.id}
                    type="button"
                    role="radio"
                    aria-checked={provider === a.id}
                    className={provider === a.id ? 'on' : ''}
                    onClick={() => setProvider(a.id)}
                  >
                    <ModelIcon provider={a.id} size={13} />
                    {a.name}
                  </button>
                ))}
              </div>
            </label>
            {provider === 'claude' && accounts.length > 1 && (
              <label className="field">
                <span>Claude account</span>
                <Select value={account ?? ''} onChange={(e) => setAccount(e.target.value || null)}>
                  {accounts.map((a) => (
                    <option key={a.id} value={a.isDefault ? '' : a.id}>
                      {rec.name(a.name)}
                    </option>
                  ))}
                </Select>
              </label>
            )}
          </div>
        )}
        {!editing && provider !== 'claude' && (
          <p className="schedule-note" role="note">
            <Icon name="alert" size={13} />
            Google and OpenAI discourage unattended runs on personal plans. Claude is the safe choice for schedules.
          </p>
        )}

        {!editing && (
          <div className="field-row">
            <label className="field">
              <span>Project</span>
              <Select
                value={project ?? ''}
                onChange={(e) => setProject(Number(e.target.value))}
                data-testid="schedule-project"
              >
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {rec.name(p.name)}
                  </option>
                ))}
              </Select>
            </label>
            <label className="field">
              <span>Folder</span>
              <Select value={folder ?? ''} onChange={(e) => setFolder(e.target.value ? Number(e.target.value) : null)}>
                <option value="">None</option>
                {folders.map((f) => (
                  <option key={f.id} value={f.id}>
                    {rec.name(f.name)}
                  </option>
                ))}
              </Select>
            </label>
          </div>
        )}

        <div className="field-row">
          <label className="field">
            <span>How often</span>
            <div className="seg" role="radiogroup" aria-label="How often">
              {(['day', 'workday', 'week', 'month'] as const).map((e) => (
                <button
                  key={e}
                  type="button"
                  role="radio"
                  aria-checked={cadence.every === e}
                  className={cadence.every === e ? 'on' : ''}
                  onClick={() => setCadence({ ...cadence, every: e })}
                  data-testid={`schedule-every-${e}`}
                >
                  Every {e === 'workday' ? 'weekday' : e}
                </button>
              ))}
            </div>
          </label>
          {cadence.every === 'week' && (
            <label className="field">
              <span>On</span>
              <Select
                value={cadence.weekday ?? 1}
                onChange={(e) => setCadence({ ...cadence, weekday: Number(e.target.value) })}
              >
                {WEEKDAYS.map((d, i) => (
                  <option key={d} value={i}>
                    {d}
                  </option>
                ))}
              </Select>
            </label>
          )}
          {cadence.every === 'month' && (
            <label className="field">
              <span>On day</span>
              <Select
                value={cadence.day ?? 1}
                onChange={(e) => setCadence({ ...cadence, day: Number(e.target.value) })}
              >
                {Array.from({ length: 28 }, (_, i) => i + 1).map((d) => (
                  <option key={d} value={d}>
                    {d}
                  </option>
                ))}
              </Select>
            </label>
          )}
          <label className="field">
            <span>At</span>
            <input
              type="time"
              className="text-input"
              value={`${pad(cadence.hour)}:${pad(cadence.minute)}`}
              onChange={(e) => {
                const [h, m] = e.target.value.split(':').map(Number);
                if (Number.isInteger(h) && Number.isInteger(m)) setCadence({ ...cadence, hour: h!, minute: m! });
              }}
            />
          </label>
        </div>

        <div className="row-actions">
          <button
            type="button"
            onClick={() => void save()}
            disabled={saving || !name.trim() || !prompt.trim()}
            data-testid="schedule-save"
          >
            {saving ? 'Saving...' : editing ? 'Save' : 'Make schedule'}
          </button>
          <button type="button" className="secondary" onClick={onClose}>
            Cancel
          </button>
        </div>
      </section>
    </div>
  );
}

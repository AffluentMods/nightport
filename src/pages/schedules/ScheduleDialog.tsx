// New schedule (d-pop-schedule): one sentence, then three lines to check: when, who, and whether it may change files.
// The sentence is read on this computer, by fixed rules. A schedule is a chat that gets these instructions on its
// own, so each run sees the ones before. What it may do is set for that one chat, never for the others.
import { useEffect, useId, useState } from 'react';
import { cadenceWords, dayAndTime, readWhen } from '../../../electron/shared/schedule-words';
import type {
  Chat,
  ClaudeAccount,
  Project,
  ProjectFolder,
  Schedule,
  ScheduleCadence,
} from '../../../electron/shared/types';
import { api, unwrap } from '../../api';
import { askFirstWords } from '../../askFirst';
import { permissionSummary } from '../../components/ChatPane';
import { useRedactor } from '../../recording';
import {
  Button,
  Card,
  Dialog,
  Field,
  Fold,
  Icon,
  Notice,
  Segments,
  Select,
  Switch,
  TextArea,
  TextInput,
} from '../../ui';
import { Chips } from '../library/Chips';
import { ReminderFields, setReminder, type ReminderDraft } from './ReminderDialog';
import { WhenFields } from './WhenFields';
import { EXAMPLES, FIRST_CADENCE, modeFor, projectNamed, type ScheduleProvider } from './scheduleDraft';
import '../SchedulesPage.css';

const AIS: readonly { value: ScheduleProvider; label: string; testId: string }[] = [
  { value: 'claude', label: 'Claude', testId: 'schedule-ai-claude' },
  { value: 'codex', label: 'ChatGPT', testId: 'schedule-ai-codex' },
  { value: 'gemini', label: 'Gemini', testId: 'schedule-ai-gemini' },
];
const nameOfAi = (p: string) => AIS.find((a) => a.value === p)?.label ?? 'Your AI';
const said = (e: unknown) => (e instanceof Error ? e.message : String(e));

export interface ScheduleDialogProps {
  projects: Project[];
  folders: ProjectFolder[];
  chats: Chat[];
  /** Where it goes, and the project to start with. */
  folderId: number | null;
  projectId: number | null;
  /** Changing one: its schedule. */
  editing?: Schedule | null;
  onDone(s: Schedule): void;
  onClose(): void;
  onError(message: string): void;
}

export function ScheduleDialog({
  projects,
  folders,
  chats,
  folderId,
  projectId,
  editing = null,
  onDone,
  onClose,
  onError,
}: ScheduleDialogProps) {
  const id = useId();
  const rec = useRedactor();
  const [line, setLine] = useState('');
  const [name, setName] = useState(editing?.name ?? '');
  const [prompt, setPrompt] = useState(editing?.prompt ?? '');
  /** What I wrote in a box of its own: the sentence doesn't change it any more. */
  const [own, setOwn] = useState({ name: false, prompt: false, project: false });
  const [cadence, setCadence] = useState<ScheduleCadence>(editing?.cadence ?? FIRST_CADENCE);
  /** A time is known: from the sentence, or picked. Until then nothing can be saved. */
  const [timed, setTimed] = useState(editing !== null);
  /** The sentence meant once: a reminder for a chat, and no schedule. */
  const [once, setOnce] = useState<ReminderDraft | null>(null);
  const [open, setOpen] = useState<'when' | 'who' | null>(null);
  const [provider, setProvider] = useState<ScheduleProvider>('claude');
  const [accounts, setAccounts] = useState<ClaudeAccount[]>([]);
  const [account, setAccount] = useState<string | null>(null);
  const [project, setProject] = useState<number | null>(projectId ?? projects[0]?.id ?? null);
  const [folder, setFolder] = useState<number | null>(folderId);
  const [changes, setChanges] = useState(false);
  const [whenOn, setWhenOn] = useState<'default' | 'auto'>('default');
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState('');
  // A schedule's name is its chat's title: while recording mode is on the box shows a stand-in and is locked.
  const lockedName = rec.on && editing !== null;

  useEffect(() => {
    if (editing) return;
    void unwrap(api.claudeAccounts.list({ status: false }))
      .then(setAccounts)
      .catch(() => setAccounts([]));
    // As new chats here start; picking another is for this schedule only.
    void unwrap(api.app.info())
      .then((i) => setWhenOn(i.newChatMode === 'auto' ? 'auto' : 'default'))
      .catch(() => undefined);
  }, [editing]);

  const read = readWhen(line);
  const write = (text: string) => {
    setLine(text);
    setFailed('');
    const r = readWhen(text);
    if (r.kind === 'once') {
      setOnce((cur) => ({ chatId: cur?.chatId ?? chats[0]?.id ?? null, at: r.at }));
      return;
    }
    setOnce(null);
    // No time in it, but I picked one: the whole sentence is what to do.
    const task = r.kind === 'repeat' ? r.task : timed ? text.trim() : '';
    if (r.kind === 'repeat') {
      setCadence(r.cadence);
      setTimed(true);
    }
    if (!own.prompt) setPrompt(task);
    if (!own.name) setName(r.kind === 'repeat' ? r.name : task.split(/[.\n]/)[0]!.slice(0, 44).trim());
    const named = own.project ? undefined : projectNamed(text, projects);
    if (named) setProject(named.id);
  };
  const pickWhen = (next: ScheduleCadence) => {
    setCadence(next);
    if (timed) return;
    setTimed(true);
    if (!own.prompt) setPrompt(line.trim());
    if (!own.name) setName(line.trim().split(/[.\n]/)[0]!.slice(0, 44).trim());
  };

  const ready = once
    ? once.chatId !== null && read.kind === 'once'
    : Boolean(timed && name.trim() && prompt.trim() && (editing || project !== null));
  const dirty = editing
    ? name !== editing.name || prompt !== editing.prompt || JSON.stringify(cadence) !== JSON.stringify(editing.cadence)
    : line.trim() !== '' || own.prompt;

  const save = async () => {
    if (!ready || saving) return;
    setSaving(true);
    setFailed('');
    try {
      if (once) {
        await setReminder(once.chatId!, once.at, read.kind === 'once' ? read.task : line.trim());
        onClose();
        return;
      }
      const same = { name: name.trim(), prompt: prompt.trim(), cadence };
      onDone(
        editing
          ? await unwrap(api.schedules.update({ id: editing.id, ...same }))
          : await unwrap(
              api.schedules.create({
                ...same,
                provider,
                claudeAccount: provider === 'claude' ? account : null,
                projectId: project!,
                folderId: folder,
                mode: modeFor(provider, changes, whenOn),
              }),
            ),
      );
    } catch (e) {
      setFailed(said(e));
      onError(said(e));
    } finally {
      setSaving(false);
    }
  };

  const projectName = (pid: number | null) => {
    const p = projects.find((x) => x.id === pid);
    return p ? rec.name(p.name) : 'no project';
  };
  const chat = editing ? chats.find((c) => c.id === editing.chatId) : undefined;
  const ai = nameOfAi(provider);
  const canOnlyRead = provider === 'claude';
  const mayChange = !canOnlyRead || changes;

  const change = (what: 'when' | 'who', label: string, testId: string) => (
    <Button
      size="sm"
      aria-expanded={open === what}
      aria-label={`${open === what ? 'Done' : 'Change'}: ${label}`}
      onClick={() => {
        setOpen(open === what ? null : what);
        // What the boxes show when they open is what it is set to.
        if (what === 'when' && !once) pickWhen(cadence);
      }}
      testId={testId}
    >
      {open === what ? 'Done' : 'Change'}
    </Button>
  );
  const words = (
    <>
      <Field label="Name" htmlFor={`${id}-name`}>
        <TextInput
          id={`${id}-name`}
          value={lockedName ? rec.name(name) : name}
          readOnly={lockedName}
          title={lockedName ? 'Turn off recording mode to rename' : undefined}
          maxLength={120}
          placeholder="Morning check"
          onChange={(e) => {
            if (lockedName) return;
            setName(e.target.value);
            setOwn({ ...own, name: true });
          }}
          testId="schedule-name"
        />
      </Field>
      <Field label="What to do each time" htmlFor={`${id}-prompt`}>
        <TextArea
          id={`${id}-prompt`}
          rows={5}
          maxLength={20_000}
          value={prompt}
          placeholder="Build the app, run the tests, and tell me only what broke."
          onChange={(e) => {
            setPrompt(e.target.value);
            setOwn({ ...own, prompt: true });
          }}
          testId="schedule-prompt"
        />
      </Field>
    </>
  );

  return (
    <Dialog
      title={editing ? 'Change schedule' : 'New schedule'}
      subtitle={editing ? 'Each run goes into the same chat.' : 'Say it in a sentence, or fill it in.'}
      onClose={onClose}
      dirty={dirty}
      testId="schedule-dialog"
      footer={
        <>
          <Button kind="quiet" onClick={onClose} data-cancel testId="schedule-cancel">
            Cancel
          </Button>
          <Button kind="main" disabled={!ready || saving} onClick={() => void save()} testId="schedule-save">
            {saving ? 'Saving' : once ? 'Set reminder' : editing ? 'Save' : 'Save schedule'}
          </Button>
        </>
      }
    >
      {failed && <Notice tone="danger" message={failed} testId="schedule-failed" />}
      {editing ? (
        words
      ) : (
        <>
          <TextArea
            aria-label="What to do and when, in your own words"
            aria-describedby={`${id}-read`}
            rows={2}
            maxLength={2000}
            value={line}
            placeholder="Every Monday at 9:00, build the app and tell me what broke."
            onChange={(e) => write(e.target.value)}
            testId="schedule-line"
          />
          <p
            id={`${id}-read`}
            // Once a time is read, the line "When" below shows it: here it is for a screen reader.
            className={
              line.trim() && (read.kind !== 'unclear' || timed)
                ? 'visually-hidden'
                : `schd-read${line.trim() ? ' is-warn' : ''}`
            }
            role="status"
            data-testid="schedule-line-read"
          >
            {!line.trim()
              ? 'Say when and what. You check it here before anything is saved.'
              : read.kind === 'repeat'
                ? `Repeats: ${cadenceWords(read.cadence)}`
                : read.kind === 'once'
                  ? `Once: ${dayAndTime(read.at)}`
                  : timed
                    ? `At the time you picked: ${cadenceWords(cadence)}`
                    : read.why}
          </p>
          {!line.trim() && (
            <Chips
              label="Examples"
              items={EXAMPLES.map((x) => ({ id: x.line, label: x.label }))}
              value={null}
              onPick={write}
            />
          )}
        </>
      )}

      <Card className="schd-lines">
        <div className="schd-line" data-testid="schedule-when">
          <div className="schd-line-top">
            <div>
              <strong>When</strong>
              <span className="schd-said">
                {once ? `Once: ${dayAndTime(once.at)}` : timed ? cadenceWords(cadence) : 'Not picked yet'}
              </span>
            </div>
            {change('when', 'when', 'schedule-when-change')}
          </div>
          {open === 'when' && (
            <div className="schd-more">
              {once ? (
                <ReminderFields chats={chats} value={once} onChange={setOnce} />
              ) : (
                <WhenFields value={cadence} onChange={pickWhen} />
              )}
            </div>
          )}
        </div>

        <div className="schd-line" data-testid="schedule-who">
          <div className="schd-line-top">
            <div>
              <strong>Who</strong>
              <span className="schd-said">
                {once
                  ? once.chatId === null
                    ? 'There is no chat yet to remind'
                    : `The chat "${rec.name(chats.find((c) => c.id === once.chatId)?.title ?? '')}"`
                  : editing
                    ? chat
                      ? `${nameOfAi(chat.provider)}, in ${projectName(chat.projectId)}`
                      : 'Its own chat'
                    : `${ai}, in ${projectName(project)}`}
              </span>
            </div>
            {!once && !editing && change('who', 'who', 'schedule-who-change')}
          </div>
          {open === 'who' && !once && !editing && (
            <div className="schd-more">
              <Segments<ScheduleProvider> options={AIS} value={provider} onChange={setProvider} label="Who does it" />
              {provider !== 'claude' && (
                <p className="schd-read is-warn" role="note">
                  <Icon name="alert" size={14} />
                  Google and OpenAI discourage unattended runs on personal plans. Claude is the safe choice for
                  schedules.
                </p>
              )}
              <div className="schd-pair">
                {provider === 'claude' && accounts.length > 1 && (
                  <Field label="Claude account" htmlFor={`${id}-account`}>
                    <Select
                      id={`${id}-account`}
                      value={account ?? ''}
                      onChange={(e) => setAccount(e.target.value || null)}
                    >
                      {accounts.map((a) => (
                        <option key={a.id} value={a.isDefault ? '' : a.id}>
                          {rec.name(a.name)}
                        </option>
                      ))}
                    </Select>
                  </Field>
                )}
                <Field label="Project" htmlFor={`${id}-project`}>
                  <Select
                    id={`${id}-project`}
                    value={project ?? ''}
                    onChange={(e) => {
                      setProject(Number(e.target.value));
                      setOwn({ ...own, project: true });
                    }}
                    data-testid="schedule-project"
                  >
                    {projects.map((p) => (
                      <option key={p.id} value={p.id}>
                        {rec.name(p.name)}
                      </option>
                    ))}
                  </Select>
                </Field>
                {folders.length > 0 && (
                  <Field label="Folder in the sidebar" htmlFor={`${id}-folder`}>
                    <Select
                      id={`${id}-folder`}
                      value={folder ?? ''}
                      onChange={(e) => setFolder(e.target.value ? Number(e.target.value) : null)}
                    >
                      <option value="">None</option>
                      {folders.map((f) => (
                        <option key={f.id} value={f.id}>
                          {rec.name(f.name)}
                        </option>
                      ))}
                    </Select>
                  </Field>
                )}
              </div>
            </div>
          )}
        </div>

        <div className="schd-line" data-testid="schedule-changes">
          <div className="schd-line-top">
            <div>
              <strong>May it change files?</strong>
              <span className="schd-said" role="status">
                {once || editing
                  ? `As that chat is set${chat ? `: ${permissionSummary(chat.permissionMode, chat.provider).label}` : ''}. Change it in the chat.`
                  : !mayChange
                    ? 'No, it only reads and tells you'
                    : canOnlyRead
                      ? whenOn === 'auto'
                        ? 'Yes, by itself'
                        : 'Yes, after you say yes to a step'
                      : `Yes. ${ai} can't be held to only reading`}
              </span>
            </div>
            {!once && !editing && canOnlyRead && (
              <Switch
                checked={changes}
                onChange={setChanges}
                label="May it change files?"
                testId="schedule-may-change"
              />
            )}
          </div>
          {!once && !editing && (
            <div className="schd-more">
              {mayChange ? (
                <>
                  <Segments<'default' | 'auto'>
                    label="Does it ask before a step?"
                    options={[
                      { value: 'default', label: 'Ask first', testId: 'schedule-mode-default' },
                      { value: 'auto', label: 'Auto', testId: 'schedule-mode-auto' },
                    ]}
                    value={whenOn}
                    onChange={setWhenOn}
                  />
                  <p className="lib-line" data-testid="schedule-mode-words">
                    {whenOn === 'default'
                      ? `${askFirstWords(provider)} When it asks and you are away, the run waits at a card until you answer.`
                      : `${permissionSummary('auto', provider).detail} This is for this schedule only: your other chats stay as they are.`}
                    {whenOn === 'default' && ' With Auto it goes on by itself, for this schedule only.'}
                  </p>
                </>
              ) : (
                <p className="lib-line">A build or a test needs this on.</p>
              )}
            </div>
          )}
        </div>
      </Card>

      {!editing && !once && (
        <Fold summary="Name and longer instructions" testId="schedule-words">
          <div className="schd-more">{words}</div>
        </Fold>
      )}
    </Dialog>
  );
}

// My other PCs on the Workspace page: what each one showed when it was last read, and the dialog where I
// let one see this PC, ask to see another, and take either back. How they talk is electron/computers.
import { useCallback, useEffect, useLayoutEffect, useId, useRef, useState } from 'react';
import type { ComputersStatus, SourceView } from '../../electron/computers/service';
import { api, unwrap } from '../api';
import { useRecording } from '../recording';
import { confirmDialog } from './ConfirmDialog';
import { homeAgo } from './HomePane';
import { Icon } from './Icon';
import { SettingNote, SettingRow, SettingsGroup } from './SettingsKit';

/** What this PC knows of the others, read again whenever that changes. Null until it was read. */
export function useComputers() {
  const [status, setStatus] = useState<ComputersStatus | null>(null);
  const [failed, setFailed] = useState(false);
  const asked = useRef(0);
  const load = useCallback(() => {
    const mine = ++asked.current;
    void unwrap(api.computers.status())
      .then((s) => {
        // An older answer never lands on a newer one.
        if (mine !== asked.current) return;
        setStatus(s);
        setFailed(false);
      })
      .catch(() => mine === asked.current && setFailed(true));
  }, []);
  useEffect(() => {
    const stop = api.computers.onChanged(load);
    load();
    return stop;
  }, [load]);
  return { status, failed, load };
}

/** How it stands with a PC this one reads, in a line. */
export function sourceLine(s: Pick<SourceView, 'state' | 'problem' | 'readAt'>, now: number): string {
  if (s.state === 'online') return 'Online';
  if (s.state === 'waiting') return `Waiting for a yes there${s.problem ? `. ${s.problem}` : ''}`;
  if (s.state === 'removed') return s.problem ?? "That computer doesn't let this one see its workspace.";
  const last = s.readAt === null ? 'Offline, nothing recent to show' : `Offline, last read ${homeAgo(s.readAt, now)}`;
  return s.problem ? `${last}. ${s.problem}` : last;
}

export function OtherPcsDialog({
  status,
  failed,
  now,
  onChanged,
  onClose,
}: {
  status: ComputersStatus | null;
  failed: boolean;
  now: number;
  onChanged(): void;
  onClose(): void;
}) {
  const { state: recording } = useRecording();
  const ref = useRef<HTMLDialogElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const invitation = useRef<HTMLInputElement>(null);
  const id = useId();
  const working = useRef(false);
  const [problem, setProblem] = useState<string | null>(null);
  /** What just happened, for a screen reader: the lists change without a word. */
  const [news, setNews] = useState('');
  const [invite, setInvite] = useState<{ link: string; expiresAt: number } | null>(null);
  const [line, setLine] = useState('');
  useLayoutEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
    return () => {
      if (d?.open) d.close();
    };
  }, []);
  // One that asked used the invitation up: it says nothing any more.
  const asking = status?.asking.length ?? 0;
  useEffect(() => {
    if (asking) setInvite(null);
  }, [asking]);
  useEffect(() => invitation.current?.focus(), [invite]);
  // What I pressed can go away with its row: the focus stays in the dialog.
  useEffect(() => {
    if (!ref.current?.contains(document.activeElement)) title.current?.focus();
  }, [status, invite]);

  /** One thing at a time. The buttons stay as they are meanwhile, so the focus does too. */
  const act = async (what: () => Promise<unknown>, done = '') => {
    if (working.current) return false;
    working.current = true;
    setProblem(null);
    setNews('');
    try {
      await what();
      setNews(done);
      return true;
    } catch (e) {
      setProblem(e instanceof Error ? e.message : String(e));
      return false;
    } finally {
      working.current = false;
      onChanged();
    }
  };
  const nameOf = (name: string, i: number, hide = recording.on) => (hide ? `Other computer ${i + 1}` : name);
  const setSharing = (on: boolean) => {
    if (!on) setInvite(null);
    void act(() => unwrap(api.computers.setSharing({ on })));
  };
  const removeReader = async (reader: string, name: string) => {
    const yes = await confirmDialog({
      title: `Stop ${name} from seeing this computer?`,
      body: 'It gets nothing new from now on. What it read before is deleted there when it next reaches this computer.',
      confirm: 'Remove',
      danger: true,
    });
    if (yes) await act(() => unwrap(api.computers.removeReader({ id: reader })), `${name} was removed.`);
  };
  const unfollow = async (source: string, name: string) => {
    const yes = await confirmDialog({
      title: `Remove ${name} from this page?`,
      body: 'What this computer read of it is deleted here. Nothing changes on that computer.',
      confirm: 'Remove',
      danger: true,
    });
    if (yes) await act(() => unwrap(api.computers.unfollow({ id: source })), `${name} was removed.`);
  };
  const old = invite !== null && invite.expiresAt <= now;

  return (
    <dialog
      ref={ref}
      className="modal-dialog wm-pcs"
      aria-labelledby={`${id}-title`}
      onClose={onClose}
      onClick={(e) => {
        if (e.target === ref.current) onClose();
      }}
      data-testid="wm-pcs-dialog"
    >
      <div className="modal-card">
        <div className="modal-head">
          <div>
            <h2 id={`${id}-title`} ref={title} tabIndex={-1}>
              Other computers
            </h2>
            <p className="muted">
              See the teams and chats of all your computers here, over your own network. It only shows them: nothing on
              another computer can be opened or changed.
            </p>
          </div>
          <button type="button" className="ghost icon-only" aria-label="Close" onClick={onClose}>
            <Icon name="x" size={16} />
          </button>
        </div>
        <div className="wm-pcs-body">
          <p className="visually-hidden" role="status">
            {news}
          </p>
          {problem && (
            <p className="wm-pcs-problem" role="alert">
              {problem}
            </p>
          )}
          {!status && <p className="muted">{failed ? "Your other computers couldn't be read." : 'Reading...'}</p>}
          {status && (
            <>
              {asking > 0 && (
                <SettingsGroup title="Waiting for your answer">
                  {status.asking.map((a, i) => (
                    <SettingRow
                      key={a.id}
                      label={`${nameOf(a.name, i)} asks to see this computer`}
                      hint={
                        <>
                          Let it in only if its screen shows <strong className="wm-code">{a.code}</strong> too.
                        </>
                      }
                      testId="wm-asking"
                    >
                      <button
                        type="button"
                        className="secondary"
                        onClick={() =>
                          void act(
                            () => unwrap(api.computers.refuse({ id: a.id })),
                            `${nameOf(a.name, i)} was refused.`,
                          )
                        }
                        data-testid="wm-pcs-refuse"
                      >
                        Refuse
                      </button>
                      <button
                        type="button"
                        className="primary"
                        onClick={() =>
                          void act(
                            () => unwrap(api.computers.approve({ id: a.id })),
                            `${nameOf(a.name, i)} can see this computer now.`,
                          )
                        }
                        data-testid="wm-pcs-approve"
                      >
                        Let it in
                      </button>
                    </SettingRow>
                  ))}
                </SettingsGroup>
              )}

              <SettingsGroup title="Computers you see here" testId="wm-pcs-sources">
                {status.sources.map((s, i) => {
                  const name = nameOf(s.name, i, recording.on || s.snapshot?.recording === true);
                  return (
                    <SettingRow
                      key={s.id}
                      label={name}
                      hint={
                        s.state === 'waiting' && s.code ? (
                          <>
                            Check that it shows <strong className="wm-code">{s.code}</strong> too, then say yes there.
                            {s.problem && ` ${s.problem}`}
                          </>
                        ) : (
                          sourceLine(s, now)
                        )
                      }
                      testId={`wm-source-${s.id}`}
                    >
                      <button
                        type="button"
                        className="secondary small"
                        aria-label={`Remove ${name}`}
                        onClick={() => void unfollow(s.id, name)}
                      >
                        Remove
                      </button>
                    </SettingRow>
                  );
                })}
                <SettingRow
                  stack
                  label="Add a computer"
                  hint="On the other computer, open Workspace, then Other computers. Turn on that it can be seen, make an invitation and paste its line here."
                  htmlFor={`${id}-line`}
                >
                  <form
                    className="wm-pcs-form"
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (!line.trim()) return;
                      void act(
                        () => unwrap(api.computers.follow({ link: line.trim() })),
                        'It was asked. Compare the six digits, then say yes there.',
                      ).then((ok) => ok && setLine(''));
                    }}
                  >
                    <input
                      id={`${id}-line`}
                      className="text-input"
                      type={recording.on ? 'password' : 'text'}
                      autoComplete="off"
                      spellCheck={false}
                      placeholder="nightport://computer?..."
                      value={line}
                      onChange={(e) => setLine(e.target.value)}
                      data-testid="wm-pcs-line"
                    />
                    <button type="submit" className="secondary" data-testid="wm-pcs-follow">
                      Ask to see it
                    </button>
                  </form>
                </SettingRow>
              </SettingsGroup>

              <SettingsGroup
                title="Computers that see this one"
                description="They get the names of your projects, teams and chats, and who is working. Never a message, a file, a path or a key."
                testId="wm-pcs-readers"
              >
                <SettingRow label="Let my other computers see this one" htmlFor={`${id}-share`}>
                  <input
                    id={`${id}-share`}
                    type="checkbox"
                    role="switch"
                    className="switch"
                    checked={status.sharing}
                    onChange={(e) => setSharing(e.target.checked)}
                    data-testid="wm-pcs-share"
                  />
                </SettingRow>
                {status.problem && <SettingNote tone="bad">{status.problem}</SettingNote>}
                {status.readers.map((r, i) => (
                  <SettingRow
                    key={r.id}
                    label={nameOf(r.name, i)}
                    hint={
                      !status.sharing
                        ? 'Gets nothing while this is off'
                        : r.lastSeen === null
                          ? 'Let in, has not looked yet'
                          : `Last looked ${homeAgo(r.lastSeen, now)}`
                    }
                    testId={`wm-reader-${r.id}`}
                  >
                    <button
                      type="button"
                      className="secondary small"
                      aria-label={`Remove ${nameOf(r.name, i)}`}
                      onClick={() => void removeReader(r.id, nameOf(r.name, i))}
                    >
                      Remove
                    </button>
                  </SettingRow>
                ))}
                {status.sharing && invite && !old && (
                  <SettingRow
                    stack
                    label="Your invitation"
                    hint="Paste this line on the other computer within 10 minutes. It works once, and you still say yes here."
                    htmlFor={`${id}-invite`}
                  >
                    <div className="wm-pcs-form">
                      <input
                        ref={invitation}
                        id={`${id}-invite`}
                        className="text-input"
                        type={recording.on ? 'password' : 'text'}
                        readOnly
                        value={invite.link}
                        onFocus={(e) => e.target.select()}
                        data-testid="wm-pcs-invitation"
                      />
                      <button
                        type="button"
                        className="secondary"
                        onClick={() =>
                          void navigator.clipboard
                            .writeText(invite.link)
                            .then(() => setNews('Copied'))
                            .catch(() => setProblem("It couldn't be copied. Select the line and copy it yourself."))
                        }
                      >
                        {news === 'Copied' ? 'Copied' : 'Copy line'}
                      </button>
                    </div>
                  </SettingRow>
                )}
                {status.sharing && (!invite || old) && (
                  <SettingRow
                    label="Invite a computer"
                    hint={
                      old
                        ? 'That invitation is too old now. Make a new one.'
                        : 'Makes a line to paste on the other computer.'
                    }
                  >
                    <button
                      type="button"
                      className="secondary"
                      onClick={() => void act(async () => setInvite(await unwrap(api.computers.invite())))}
                      data-testid="wm-pcs-invite"
                    >
                      Make an invitation
                    </button>
                  </SettingRow>
                )}
              </SettingsGroup>
            </>
          )}
        </div>
      </div>
    </dialog>
  );
}

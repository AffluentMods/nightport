// "Tell several chats the same thing": one message, the chats that get it, and then how each of them is doing with it.
import { useId, useMemo, useState } from 'react';
import { isBroadcastActive, type BroadcastSnapshot } from '../../../electron/shared/broadcast';
import { resolveChatCandidates, type ChatCandidate } from '../../../electron/shared/chat-resolver';
import { api, unwrap } from '../../api';
import { useDraft } from '../../components/useDraft';
import { useRedactor } from '../../recording';
import { startOrder } from '../../start-order';
import { Button, Card, ChoiceCard, Page, Row, SearchField, StateMark, TextArea } from '../../ui';
import { Face } from './Face';
import { aiNameOf } from './names';
import { clip } from './talk-words';
import { PHASE, toldWords } from './told';
import './team.css';
import './tell.css';

/** Chats of other folders shown before the rest: a filter or a press brings them all. */
const OTHERS_MOST = 12;

/** "Last used 4 minutes ago", from when the chat last did something. */
function idleWords(at: number | null | undefined): string {
  if (!at) return 'Not used yet';
  const ago = (n: number, unit: string) => `Last used ${n} ${unit}${n === 1 ? '' : 's'} ago`;
  const mins = Math.max(0, Math.round((Date.now() - at) / 60_000));
  if (mins < 1) return 'Used just now';
  if (mins < 60) return ago(mins, 'minute');
  const hours = Math.round(mins / 60);
  return hours < 48 ? ago(hours, 'hour') : ago(Math.round(hours / 24), 'day');
}

export interface TellPageProps {
  candidates: readonly ChatCandidate[];
  currentFolderId: number | null;
  currentFolderName: string | null;
  currentProjectId: number;
  currentProjectName: string | null;
  /** The last message told, while it is kept. */
  snapshot: BroadcastSnapshot | null;
  /** Opened to see how it is doing, also when all of them have finished. */
  told?: boolean;
  onSnapshot(snapshot: BroadcastSnapshot): void;
  onDismiss(): void;
  onOpenChat(projectId: number, chatId: number): void;
  onSideBySide(): void;
  onBack?(): void;
  onError(message: string): void;
}

export function TellPage(props: TellPageProps) {
  const { snapshot, told } = props;
  const [seeing, setSeeing] = useState(() => snapshot !== null && (told || isBroadcastActive(snapshot)));
  return seeing && snapshot ? (
    <Told {...props} snapshot={snapshot} onAgain={() => setSeeing(false)} />
  ) : (
    <Compose {...props} onSee={() => setSeeing(true)} />
  );
}

function Compose({
  candidates,
  currentFolderId,
  currentFolderName,
  currentProjectId,
  currentProjectName,
  snapshot,
  onSnapshot,
  onSideBySide,
  onBack,
  onError,
  onSee,
}: TellPageProps & { onSee(): void }) {
  // Rows show stand-ins while recording mode is on; the filter still reads the real names.
  const rec = useRedactor();
  const base = useId();
  const [query, setQuery] = useState('');
  const [picked, setPicked] = useState<number[]>([]);
  const [text, setText] = useDraft('nightport:draft:tell');
  const [sending, setSending] = useState(false);
  const [all, setAll] = useState(false);

  const tiers = useMemo(
    () =>
      resolveChatCandidates(
        query,
        { currentFolderId, currentFolderName, currentProjectId, currentProjectName },
        candidates,
      ),
    [query, currentFolderId, currentFolderName, currentProjectId, currentProjectName, candidates],
  );
  // One archived meanwhile is no longer picked.
  const selected = picked.filter((id) => candidates.some((c) => c.chatId === id));
  const order = useMemo(() => startOrder(selected, candidates), [selected.join(), candidates]); // eslint-disable-line react-hooks/exhaustive-deps
  const nameOf = (id: number) => rec.name(candidates.find((c) => c.chatId === id)?.title ?? '');
  const when = (id: number): string | null => {
    const o = order.get(id);
    if (!o) return null;
    if (o.when === 'after') return `Starts after ${nameOf(o.chatId)}, in the same folder`;
    if (o.when === 'now') return 'Starts now';
    if (o.when === 'busy') return 'Starts when it has finished what it is on';
    return "Paused, so it won't get this";
  };
  const reached = selected.filter((id) => order.get(id)?.when !== 'paused').length;
  const toggle = (id: number) => setPicked((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]));

  const send = async () => {
    const words = text.trim();
    if (!words || !reached || sending) return;
    setSending(true);
    try {
      onSnapshot(
        await unwrap(api.broadcast.start({ dispatchId: crypto.randomUUID(), chatIds: selected, text: words })),
      );
      setText('');
      onSee();
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
      setSending(false);
    }
  };

  const card = (c: ChatCandidate) => {
    const on = selected.includes(c.chatId);
    const ai =
      c.profileName || (c.provider === 'api' && c.account)
        ? rec.name(c.profileName ?? c.account!)
        : `${aiNameOf(c.provider)}${c.account ? `, ${rec.name(c.account)}` : ''}`;
    return (
      <ChoiceCard
        key={c.chatId}
        multi
        selected={on}
        title={rec.name(c.title)}
        subtitle={
          <>
            {[rec.name(c.folderLabel), ai, c.branch ? rec.name(c.branch) : ''].filter(Boolean).join(', ')}.{' '}
            {on ? (
              <span data-testid={`broadcast-when-${c.chatId}`}>{when(c.chatId)}</span>
            ) : c.paused ? (
              'Paused'
            ) : c.busy ? (
              'Working'
            ) : (
              idleWords(c.lastAt)
            )}
          </>
        }
        onClick={() => toggle(c.chatId)}
        testId={`broadcast-pick-${c.chatId}`}
      />
    );
  };
  const others =
    all || query.trim() ? tiers.other : tiers.other.filter((c, i) => i < OTHERS_MOST || selected.includes(c.chatId));
  const here = tiers.current.map((c) => c.chatId);
  const allHere = here.length > 0 && here.every((id) => selected.includes(id));

  return (
    <Page
      title="Tell several chats the same thing"
      subtitle="One message. Each chat answers in its own place."
      testId="broadcast-page"
      {...(onBack ? { back: { label: 'Team up', onClick: onBack } } : {})}
    >
      {snapshot && (
        <Card>
          <Row
            icon="send"
            title={`The last one: ${clip(rec.text(snapshot.text), 80)}`}
            subtitle={toldWords(snapshot)}
            chevron
            onClick={onSee}
            testId="broadcast-last"
          />
        </Card>
      )}
      <TextArea
        aria-label="Message"
        value={text}
        autoFocus
        placeholder="For example: write the date day first from now on"
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== 'Enter' || !(e.ctrlKey || e.metaKey)) return;
          e.preventDefault();
          void send();
        }}
        testId="broadcast-input"
      />
      <section aria-labelledby={`${base}w`}>
        <div className="tell-head">
          <h2 className="tu-h" id={`${base}w`}>
            Which chats?
          </h2>
          <SearchField
            value={query}
            onChange={setQuery}
            label="Find a chat"
            placeholder="Find a chat, a project or an AI"
            testId="broadcast-filter"
          />
        </div>
        {!tiers.current.length && !tiers.other.length && (
          <p className="tu-hint">{candidates.length ? 'No chat like that.' : 'You have no chats yet.'}</p>
        )}
        {tiers.current.length > 0 && (
          <div className="tell-group" role="group" aria-label={rec.text(tiers.currentTierLabel)}>
            <div className="tell-sub">
              <span>{rec.text(tiers.currentTierLabel)}</span>
              {here.length > 1 && (
                <Button
                  kind="quiet"
                  size="sm"
                  aria-pressed={allHere}
                  onClick={() =>
                    // Only this folder's chats change: ones picked in other folders stay picked.
                    setPicked((cur) =>
                      allHere ? cur.filter((id) => !here.includes(id)) : [...new Set([...cur, ...here])],
                    )
                  }
                  testId="broadcast-select-folder"
                >
                  {allHere ? 'None of these' : `All ${here.length} of these`}
                </Button>
              )}
            </div>
            {tiers.current.map(card)}
          </div>
        )}
        {tiers.other.length > 0 && (
          <div className="tell-group" role="group" aria-label="Your other chats">
            {tiers.current.length > 0 && (
              <div className="tell-sub">
                <span>Your other chats</span>
              </div>
            )}
            {others.map(card)}
            {others.length < tiers.other.length && (
              <Button kind="quiet" size="sm" onClick={() => setAll(true)} testId="broadcast-all">
                Show all {tiers.other.length}
              </Button>
            )}
          </div>
        )}
      </section>
      <div className="tu-go tell-go">
        <Button kind="quiet" size="sm" onClick={onSideBySide} testId="broadcast-compare">
          Several versions of one job instead
        </Button>
        <span className="tu-go-why" role="status" data-testid="broadcast-selected-count">
          {selected.length === 0
            ? 'Pick at least one chat.'
            : `${selected.length} ${selected.length === 1 ? 'chat' : 'chats'} picked`}
        </span>
        <Button
          kind="main"
          size="lg"
          disabled={sending || !reached || !text.trim()}
          onClick={() => void send()}
          testId="broadcast-submit"
        >
          {sending ? 'Sending' : 'Send'}
        </Button>
      </div>
    </Page>
  );
}

function Told({
  snapshot,
  onSnapshot,
  onDismiss,
  onOpenChat,
  onBack,
  onError,
  onAgain,
}: TellPageProps & { snapshot: BroadcastSnapshot; onAgain(): void }) {
  const rec = useRedactor();
  const active = isBroadcastActive(snapshot);
  const ask = (what: Promise<BroadcastSnapshot>) =>
    void what.then(onSnapshot).catch((e: unknown) => onError(e instanceof Error ? e.message : String(e)));
  return (
    <Page
      title="Tell several chats the same thing"
      subtitle={<span data-testid="broadcast-stats">{toldWords(snapshot)}</span>}
      testId="broadcast-told"
      {...(onBack ? { back: { label: 'Team up', onClick: onBack } } : {})}
      actions={
        active ? (
          <Button
            icon="stop"
            onClick={() => ask(unwrap(api.broadcast.stop({ dispatchId: snapshot.dispatchId })))}
            testId="broadcast-stop-all"
          >
            Stop all of them
          </Button>
        ) : undefined
      }
    >
      <Card padded>
        <p className="tell-words">{rec.text(snapshot.text)}</p>
      </Card>
      <Card>
        {snapshot.rows.map((row) => (
          <Row
            key={row.chatId}
            className={`tell-row phase-${row.phase}`}
            leading={<Face who={{ provider: row.provider }} />}
            title={rec.name(row.title)}
            subtitle={
              <>
                <span data-testid={`broadcast-folder-${row.chatId}`}>
                  {[row.folderName ? rec.name(row.folderName) : '', aiNameOf(row.provider)].filter(Boolean).join(', ')}
                </span>
                {row.attempt > 1 && `. Try ${row.attempt}`}
                {row.reason && `. ${rec.text(row.reason)}`}
              </>
            }
            trailing={
              <>
                <span data-testid={`broadcast-row-${row.chatId}`} data-phase={row.phase}>
                  <StateMark state={PHASE[row.phase].state} label={PHASE[row.phase].words} />
                </span>
                {(row.phase === 'failed' || row.phase === 'cancelled') && (
                  <Button
                    size="sm"
                    aria-label={`Send it to ${rec.name(row.title)} again`}
                    onClick={() =>
                      ask(
                        unwrap(
                          api.broadcast.retry({
                            dispatchId: snapshot.dispatchId,
                            chatId: row.chatId,
                            attempt: row.attempt,
                          }),
                        ),
                      )
                    }
                    testId={`broadcast-retry-${row.chatId}`}
                  >
                    Send again
                  </Button>
                )}
                {row.projectId > 0 && (
                  <Button
                    size="sm"
                    aria-label={`Open ${rec.name(row.title)}`}
                    onClick={() => onOpenChat(row.projectId, row.chatId)}
                    testId={`broadcast-jump-${row.chatId}`}
                  >
                    Open
                  </Button>
                )}
              </>
            }
          />
        ))}
      </Card>
      <div className="tu-go">
        {!active && (
          <Button
            kind="quiet"
            onClick={() => {
              onDismiss();
              onAgain();
            }}
            testId="broadcast-dismiss"
          >
            Take this off
          </Button>
        )}
        <span className="tu-go-why">{active ? 'You can leave this page. They go on.' : ''}</span>
        <Button onClick={onAgain} testId="broadcast-again">
          Tell them something else
        </Button>
      </div>
    </Page>
  );
}

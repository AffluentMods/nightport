import { useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { redactToolInput } from '../../electron/shared/find-text';
import { deleteTargets, targetsName } from '../../electron/shared/delete-targets';
import type { ChatPermissionMode, PermissionRequest, ProviderId } from '../../electron/shared/types';
import { ToolDetails, toolSummary } from './ToolCard';
import { useRecording } from '../recording';
import { atItsEnd, focusAfterAnswer, mayAnswer, useCommandInSight } from './useCommandInSight';
import { changesMemory, isCommandTool, plainPermissionCopy } from './chat20/aiPermissions';
import { SayNo } from './needs/SayNo';
import { UndoLine } from './needs/UndoLine';
import { whyWords } from './needs/words';
import { Tag } from '../ui';
import './permission-card.css';

interface Props {
  request: PermissionRequest;
  providerName: string;
  /** Provider id when known, so checkpoint/undo notes are only shown where really made today. */
  provider?: ProviderId;
  /** Its working folder; left out where the chat's own page isn't open (a huddle). */
  cwd?: string;
  /** The chat that asks, so the saved copies can say whether it can be undone. */
  chatId?: number;
  /** What that chat's AI may do by itself: why it asks. */
  mode?: ChatPermissionMode;
  /** With a promise, the card takes no second answer while this one is on its way. */
  onAnswer(answer: {
    allow: boolean;
    message?: string;
    remember?: boolean;
    always?: boolean;
    server?: 'once' | 'always';
    browserSite?: boolean;
  }): void | Promise<unknown>;
}

/** The crew tools say what they'd do in words: whom a message goes to, or that a helper starts. */
function crewTitle(tool: string, input: unknown): string | null {
  const i = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  const to = typeof i.to === 'string' ? i.to : '';
  if (tool === 'mcp__switchboard__message_chat')
    return `send this to ${/^\d+$/.test(to) ? `chat ${to}${typeof i.title === 'string' && i.title ? ` ("${i.title}")` : ''}` : to === 'codex' ? 'ChatGPT' : to || 'another chat'}${i.wait === false ? '' : ' and wait for its answer'}`;
  if (tool === 'mcp__switchboard__start_helper')
    return 'start a helper on your helper account, in its own worktree, with this task';
  if (tool === 'mcp__switchboard__start_huddle') {
    const who = Array.isArray(i.with) && i.with.length ? i.with.join(' and ') : 'the other models';
    return i.mode === 'plan'
      ? `ask the others to plan: a talk it leads, with fresh ${who}, once this turn ends, on this brief; no changes until they agree and you end the talk, then it does the work`
      : `ask the others: a talk it leads, with fresh ${who}, once this turn ends, on this brief`;
  }
  if (tool === 'mcp__switchboard__ask_assistant') {
    const target =
      typeof i.plugin === 'string' && i.plugin.trim()
        ? i.plugin.trim()
        : typeof i.name === 'string' && i.name.trim()
          ? i.name.trim()
          : typeof i.url === 'string' && i.url.trim()
            ? i.url.trim()
            : 'a tool server';
    const req = typeof i.request === 'string' && i.request.trim() ? `: "${i.request.trim().slice(0, 140)}"` : '';
    return `ask Ask Nightport (your manager) to set up ${target}${req}`;
  }
  return null;
}

/** A card for each request: a reason I typed, and the keyboard's place on Allow, never pass to the next one. */
export function PermissionCard(props: Props) {
  return <Card key={props.request.requestId} {...props} />;
}

/** What a yes needs: whether what it is for was seen, and the line that says why it can't be given yet. */
interface Yes {
  seen(): boolean;
  /** The id of that line, while there is more to read. */
  waits?: string;
}

/**
 * All of it with the answers under it, at any size of window: the text scrolls, the answers stay. A yes counts once its
 * end was in sight, as on the card itself. No and Close always do.
 */
function AllOfIt({
  title,
  children,
  answers,
  onClose,
}: {
  title: string;
  children: React.ReactNode;
  answers(yes: Yes): React.ReactNode;
  onClose(): void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const textRef = useRef<HTMLDivElement>(null);
  const [more, setMore] = useState(true);
  /** I was at its end. It stays so, also in a smaller window: the text never changes. */
  const read = useRef(false);
  const why = useId();
  const look = () => {
    const text = textRef.current;
    if (!text || text.clientHeight === 0) return;
    if (atItsEnd(text)) read.current = true;
    setMore(!read.current);
  };
  useLayoutEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
    // On the text, so a key meant for the card doesn't answer here.
    textRef.current?.focus();
    look();
    window.addEventListener('resize', look);
    return () => window.removeEventListener('resize', look);
  }, []);
  return (
    <dialog
      ref={ref}
      className="modal-dialog permission-all"
      aria-label={title}
      onClose={onClose}
      data-testid="permission-all"
    >
      <div className="modal-card permission-all-card">
        <div className="permission-title">{title}</div>
        {/* eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- the keyboard scrolls it */}
        <div ref={textRef} className="permission-all-text" tabIndex={0} onScroll={look}>
          {children}
        </div>
        <span id={why} className="small-label" role="status" data-testid="permission-all-more">
          {more
            ? 'There is more below. You can say yes once you have scrolled to its end.'
            : 'You have seen all of it.'}
        </span>
        <div className="permission-actions" onKeyDown={noRepeat}>
          {answers({
            seen: () => Boolean(textRef.current && mayAnswer(textRef.current, read.current)),
            ...(more ? { waits: why } : {}),
          })}
          <button type="button" className="ghost" onClick={() => ref.current?.close()}>
            Close
          </button>
        </div>
      </div>
    </dialog>
  );
}

/**
 * A key held down answers one card, not the ones after it. Enter presses a button again and again, and the space bar
 * when it is let go, on whatever button it was last said to be down.
 */
const noRepeat = (e: React.KeyboardEvent) => {
  if (e.repeat && (e.key === 'Enter' || e.key === ' ')) e.preventDefault();
};

/** An answer that did not get through can be given again after this. */
const AGAIN_MS = 1500;

function Card({ request, providerName, provider, cwd, chatId, mode, onAnswer }: Props) {
  const [denying, setDenying] = useState(false);
  const { boxRef, actionsRef, hidden, cut, read, inSight } = useCommandInSight();
  const [all, setAll] = useState(false);
  const cardRef = useRef<HTMLDivElement>(null);
  const answered = useRef(false);
  // The card goes with its answer, and the keyboard's place with it, unless I moved on already.
  useLayoutEffect(() => {
    const card = cardRef.current!;
    const around: Element[] = [];
    for (let p = card.parentElement; p; p = p.parentElement) around.push(p);
    return () => {
      const at = document.activeElement;
      if (answered.current && (at === document.body || card.contains(at)))
        setTimeout(() => {
          if (document.activeElement === document.body) focusAfterAnswer(around);
        });
    };
  }, []);
  const answer = (a: Parameters<Props['onAnswer']>[0]) => {
    // One card, one answer: a second press while the first is on its way does nothing.
    if (answered.current) return;
    answered.current = true;
    setDenying(false);
    void Promise.resolve(onAnswer(a))
      .catch(() => undefined)
      .finally(() => setTimeout(() => (answered.current = false), AGAIN_MS));
  };
  const { redactor: r, version } = useRecording();
  const leaf =
    cwd
      ?.replace(/[\\/]+$/, '')
      .split(/[\\/]/)
      .pop() || cwd;
  // What the card shows. The answer names the request by its id, so it is always for the real one.
  const input = useMemo(
    () => redactToolInput(r, request.input),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the version says when the masker changed
    [r, version, request.input],
  );
  const server = r.text(request.mcpServer);
  const site = r.on ? 'this site' : request.browserSite;
  const summary = toolSummary(request.tool, input);
  const crew = crewTitle(request.tool, request.input);
  // Nightport's own memory tool is said as what it changes, as a file tool on the same files is.
  const mcp = changesMemory(request) ? null : /^mcp__(.+?)__(.+)$/.exec(request.tool);
  // The command itself is in full under the title: the title doesn't repeat it.
  const command = isCommandTool(request.tool);
  // Empty lines at the front would fill the box and push what runs out of it.
  const shown = command ? { ...(input as object), command: summary.replace(/^(?:[^\S\n]*\n)+/, '') } : input;
  const lines = command ? summary.trimEnd().split('\n').length : 0;
  const targets = deleteTargets(request.tool, input);
  const copy = plainPermissionCopy(request, providerName, summary, crew ? r.text(crew) : null, {
    deletes: targets ? targetsName(targets) : undefined,
    cwd,
    provider,
    maskPath: r.on ? (p) => r.path(p) : undefined,
  });

  const why = [
    mode && provider
      ? whyWords(request, provider, mode)
      : request.risk?.once
        ? 'A step like this asks on every setting.'
        : null,
    request.risk?.once ? 'Your yes is for this one step only.' : null,
  ]
    .filter(Boolean)
    .join(' ');

  const hasRepeatOptions = Boolean(
    request.canRemember ||
    (request.browserSite && !request.mcpServer && !request.risk?.once) ||
    request.file ||
    request.mcpServer,
  );

  /** Primary allow + No buttons (used on the card and inside AllOfIt). */
  const primaryAnswers = ({ seen, waits }: Yes, inModal = false) => {
    // Still reached with Tab, so the keyboard and a screen reader get to why.
    const notYet = waits ? { 'aria-disabled': true, 'aria-describedby': waits } : {};
    /** Nobody says yes to what they can't see: then the press opens it, and the yes is given there. */
    const allow = (e: React.MouseEvent, a: Omit<Parameters<Props['onAnswer']>[0], 'allow'> = {}) => {
      // The second half of a double click meant the card that stood here before.
      if (e.detail > 1) return;
      if (seen()) answer({ allow: true, ...a });
      else setAll(true);
    };
    return (
      <>
        <button
          type="button"
          className="secondary"
          onClick={() => {
            if (inModal) setAll(false);
            setDenying(true);
          }}
          data-testid="permission-deny"
        >
          No, and say why
        </button>
        {request.mcpServer ? (
          <button
            type="button"
            data-yes
            {...notYet}
            onClick={(e) => allow(e, { server: 'once' })}
            title={`${server}'s tools run without asking in this chat until this job is done.`}
            data-testid="permission-allow-once"
          >
            Allow once
          </button>
        ) : (
          <button
            type="button"
            data-yes
            {...notYet}
            className={copy.danger ? 'secondary danger' : undefined}
            onClick={(e) => allow(e)}
            data-testid="permission-allow"
          >
            {copy.allowLabel}
          </button>
        )}
      </>
    );
  };

  /** Repeat-allowance options tucked under "Do not ask for this again", each stating exactly what it allows. */
  const repeatOptions = (seen: () => boolean) => {
    const allow = (e: React.MouseEvent, a: Omit<Parameters<Props['onAnswer']>[0], 'allow'> = {}) => {
      if (e.detail > 1) return;
      if (seen()) answer({ allow: true, ...a });
      else setAll(true);
    };
    return (
      <div className="permission-repeat-body" onKeyDown={noRepeat}>
        {request.mcpServer && (
          <div className="permission-repeat-item">
            <p className="permission-repeat-note">
              Lets {server}'s tools run without asking in this chat. Other chats still ask.
            </p>
            <button
              type="button"
              className="secondary small"
              onClick={(e) => allow(e, { server: 'always' })}
              data-testid="permission-allow-always"
            >
              Always allow {server}
            </button>
          </div>
        )}
        {request.canRemember && (
          <div className="permission-repeat-item">
            <p className="permission-repeat-note" data-testid="permission-remember-scope">
              {r.text(copy.rememberScope)}
            </p>
            <button
              type="button"
              className="secondary small"
              onClick={(e) => allow(e, { remember: true })}
              data-testid="permission-allow-chat"
            >
              Allow for this chat
            </button>
          </div>
        )}
        {request.browserSite && !request.mcpServer && !request.risk?.once && (
          <div className="permission-repeat-item">
            <p className="permission-repeat-note">
              Lets chats open and act on {site} without asking. Mail, money, sign-in, file upload, delete and publish
              still ask. Remove anytime in Settings, Extra tools.
            </p>
            <button
              type="button"
              className="secondary small"
              onClick={(e) => allow(e, { browserSite: true })}
              data-testid="permission-allow-site"
            >
              Always allow {site}
            </button>
          </div>
        )}
        {request.file && (
          <div className="permission-repeat-item">
            <p className="permission-repeat-note">
              Never ask again about {r.path(request.file)}, in any chat. Remove anytime in Settings, Privacy.
            </p>
            <button
              type="button"
              className="secondary small"
              onClick={(e) => allow(e, { always: true })}
              data-testid="permission-allow-file"
            >
              Always allow this file
            </button>
          </div>
        )}
      </div>
    );
  };

  return (
    <div
      ref={cardRef}
      className={`permission-card${request.risk ? ' has-risk' : ''}`}
      tabIndex={-1}
      role="group"
      aria-label={`Permission request for ${request.tool}`}
      data-testid="permission-card"
    >
      <div className="permission-title">
        {crew ? (
          <span data-testid="permission-crew">{r.text(copy.title)}</span>
        ) : mcp ? (
          <span>
            {providerName} wants to use <strong>{mcp[2]!.replace(/_/g, ' ')}</strong>
            {` from ${r.text(mcp[1]!.replace(/_/g, ' '))}`}
            {summary && (
              <span className="muted"> on {summary.length > 80 ? `${summary.slice(0, 80)}...` : summary}</span>
            )}
          </span>
        ) : (
          <span>{r.text(copy.title)}</span>
        )}
        {request.risk && (
          <span
            className="permission-risk"
            title="Nightport's own rules read this from the step itself"
            data-testid="permission-risk"
          >
            <Tag tone="warn">{request.risk.label}</Tag>
          </span>
        )}
      </div>
      <div className="permission-undo-line">{r.text(copy.description)}</div>
      {copy.appNote && <div className="permission-undo-line">{r.text(copy.appNote)}</div>}
      {copy.providerNote && (
        <div className="small-label" data-testid="permission-provider-note">
          {r.text(copy.providerNote)}
        </div>
      )}
      {r.on && (
        <div className="small-label" data-testid="permission-recording">
          Recording mode is on, so names and paths here can be stand-ins. Your answer is for the real ones.
        </div>
      )}
      <div className="permission-facts">
        {chatId !== undefined && !crew && <UndoLine chatId={chatId} request={request} />}
        {why && (
          <p className="permission-fact" data-testid="permission-why">
            Why ask? {why}
          </p>
        )}
        {copy.where ? (
          <p className="permission-fact" data-testid="permission-where">
            Where? <span className="mono">{copy.where}</span>, outside this project
          </p>
        ) : cwd && leaf ? (
          <p className="permission-fact">
            Where?{' '}
            <span className="mono" title={r.path(cwd)}>
              {r.name(leaf)}
            </span>
          </p>
        ) : null}
      </div>
      {/* Exact command in a fold that starts open on purpose: a yes only goes to what is in sight;
          closing the fold hides the command and causes Allow to open the full view first. So does a
          command that is cut off, until I scrolled to its end. */}
      <details className="permission-exact" open>
        <summary>{command ? 'Show the exact command' : 'Show exact details'}</summary>
        {/* eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- the keyboard scrolls it */}
        <div ref={boxRef} className="permission-what" tabIndex={cut ? 0 : undefined} data-testid="permission-what">
          <ToolDetails tool={request.tool} input={shown} />
        </div>
      </details>
      {cut && (
        <div className="permission-more">
          <span className="small-label">
            {lines > 1 ? `${lines} lines. ` : ''}
            {read ? 'You have been to its end.' : 'A yes opens all of it first, unless you scroll to its end.'}
          </span>
          <button type="button" className="ghost small" onClick={() => setAll(true)} data-testid="permission-see-all">
            See all of it
          </button>
        </div>
      )}
      {all && (
        <AllOfIt
          title={command ? `${providerName} wants to run this command` : `What ${providerName} asks for`}
          answers={(yes) => primaryAnswers(yes, true)}
          onClose={() => setAll(false)}
        >
          <ToolDetails tool={request.tool} input={shown} />
        </AllOfIt>
      )}
      <div ref={actionsRef} className={`permission-actions${hidden ? ' is-hidden-command' : ''}`} onKeyDown={noRepeat}>
        {hidden && (
          <span className="permission-unseen" role="status">
            {command ? 'The command' : 'What it asks for'} is out of sight. A yes opens it first.
          </span>
        )}
        {primaryAnswers({ seen: inSight })}
      </div>
      {hasRepeatOptions && (
        <details className="permission-repeat" data-testid="permission-repeat">
          <summary>Do not ask for this again</summary>
          {repeatOptions(inSight)}
        </details>
      )}
      {denying && (
        <SayNo
          name={providerName}
          onNo={(message) => answer({ allow: false, message })}
          onClose={() => setDenying(false)}
        />
      )}
    </div>
  );
}

// The parts of a talk's page: one row for each of them, one more that joins, the files they made, and my own box.
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import type { Chat, FilePreview, HuddleFile, HuddleState } from '../../../electron/shared/types';
import { opensInApp } from '../../../electron/shared/file-kinds';
import { redactToolInput } from '../../../electron/shared/find-text';
import { api, unwrap } from '../../api';
import { FullView, fileSize } from '../../components/FilesPane';
import { LinkFromContext } from '../../components/snippetContext';
import { toolSummary } from '../../components/ToolCard';
import { formatWhen } from '../../format';
import { parseHuddleReply } from '../../huddle-stand';
import { useNewest } from '../../newest';
import { toolWords } from '../../words';
import { Button, Card, Icon, Row, Section, Tag } from '../../ui';
import { Busy, Face } from './Face';
import { FileChips } from './FileChips';
import { aiNameOf } from './names';
import { SeatPanel, type SeatInfo } from './seats';
import { Length } from './TalkSetup';
import { STANCE_WORDS, lastSaid, stanceOf } from './talk-words';
import { TALK_MOST, type Talk } from './useTalk';

const NUMBER = ['them', 'it', 'both', 'all three', 'all four', 'all five', 'all six', 'all seven', 'all eight'];
const LEFT_OUT = /left it out/i;

const outWords = (why: string): string =>
  LEFT_OUT.test(why) ? 'Left out' : /usage|limit|quota|credit/i.test(why) ? 'Plan used up' : "Couldn't answer";

/** One of them: what it says, where it stands, and behind a press its steps, its chat and its model. */
export function Member({
  t,
  state,
  m,
  info,
  canLeave,
}: {
  t: Talk;
  state: HuddleState;
  m: Chat;
  info: SeatInfo;
  canLeave: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [model, setModel] = useState(false);
  const { rec } = t;
  const name = t.nameOf(m.id);
  const out = state.out?.[m.id];
  const busy = t.answering(m.id);
  const doing = t.doing(m.id);
  const said = rec.text(lastSaid(state.entries, m.id));
  const stance = out ? null : stanceOf(state, m.id);
  const steps = t.stepsOf(m.id);
  const draft = parseHuddleReply(t.live[m.id]?.draft ?? '', { streaming: true }).body;
  const asking = (t.live[m.id]?.asking.length ?? 0) > 0;
  const used = info.used(m);
  const words = doing ? `${doing}.${said ? ` ${said}` : ''}` : said || (out ? rec.text(out) : 'Nothing yet');
  // The one that leads writes the answer, so it stays.
  const leave = t.running && canLeave && !out && m.id !== state.chatId && (
    <Button
      kind="quiet"
      size="sm"
      aria-label={`Leave ${name} out`}
      title="The others go on without it"
      onClick={() => t.act(api.huddle.leaveOut({ id: state.id, chatId: m.id }))}
      testId={`huddle-leave-out-${m.id}`}
    >
      Leave out
    </Button>
  );
  return (
    <div
      className={`talk-member${out ? ' is-out' : ''}`}
      data-testid={`huddle-strip-${m.id}`}
      data-offline={out ? 'true' : undefined}
    >
      <div className="talk-member-row">
        {busy ? <Busy /> : <Face who={m} dim={Boolean(out)} />}
        <button
          type="button"
          className="talk-member-main"
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
          title={open ? 'Close its part' : 'Its steps, its chat and its model'}
        >
          <span className="talk-member-name">{name}</span>
          <span className="talk-member-words">{words}</span>
        </button>
        <span className="talk-member-side">
          {state.critic === m.id && <Tag>Disagrees on purpose</Tag>}
          {out ? (
            <Tag tone={LEFT_OUT.test(out) ? 'neutral' : 'warn'}>{outWords(out)}</Tag>
          ) : asking ? (
            <Tag tone="warn">Needs you</Tag>
          ) : (
            stance &&
            !busy && (
              <Tag tone={stance === 'agrees' ? 'ok' : stance === 'changed' ? 'brand' : 'warn'}>
                {STANCE_WORDS[stance]}
              </Tag>
            )
          )}
          {busy && leave}
          <Icon name={open ? 'chevronDown' : 'chevronRight'} size={16} />
        </span>
      </div>
      {open && (
        <div className="talk-member-more">
          {m.teamRoleName && <p className="tu-hint">Its job: {m.teamRoleName}</p>}
          {out && <p className="tu-hint">{rec.text(out)}</p>}
          {steps.length > 0 && (
            <ol className="talk-steps" aria-label={`Steps of ${name}`}>
              {steps.map((s) =>
                s.type === 'tool' ? (
                  <li key={s.id}>
                    <span>{toolWords(s.tool)}</span>{' '}
                    {/* Masked before it is shortened: a cut path no longer looks like one. */}
                    <span className="tu-hint">{toolSummary(s.tool, redactToolInput(rec, s.input))}</span>
                    {s.ok === false && <span className="talk-step-bad">, this didn&apos;t work</span>}
                  </li>
                ) : null,
              )}
            </ol>
          )}
          {draft && <p className="talk-draft">{rec.text(draft.slice(-1500))}</p>}
          {!out && !steps.length && !draft && <p className="tu-hint">No steps in this round yet.</p>}
          <div className="tu-buttons">
            <Button
              size="sm"
              icon="external"
              aria-label={`Open the chat of ${name}`}
              onClick={() => t.onOpenChat(t.workIn(m.id))}
              testId={`huddle-open-${m.id}`}
            >
              Open its chat
            </Button>
            <Button
              size="sm"
              aria-expanded={model}
              onClick={() => setModel((v) => !v)}
              testId={`huddle-strip-model-${m.id}`}
            >
              {info.modelName(m)}
              {used !== null && `, ${used}% of its plan used`}
            </Button>
            {busy && (
              <Button
                size="sm"
                icon="stop"
                title="Stops what it does in this round. The talk goes on."
                onClick={() => void unwrap(api.huddle.stopMember({ id: state.id, chatId: m.id })).catch(t.report)}
                testId={`huddle-stop-${m.id}`}
              >
                Stop its turn
              </Button>
            )}
            {!busy && leave}
          </div>
          {model && (
            <>
              <p className="tu-hint">Its next answer uses what you pick.</p>
              <SeatPanel seat={m} who={name} info={info} onPick={(pick) => t.setSeat(m.id, pick)} />
            </>
          )}
        </div>
      )}
    </div>
  );
}

/** One more joins, from the next round on. */
export function AddOne({ t, state }: { t: Talk; state: HuddleState }) {
  const [open, setOpen] = useState(false);
  type Who = Parameters<Talk['join']>[0];
  const here = t.inRoom;
  const can: { key: string; name: string; face: ReactNode; who: Who }[] = t.inFolder
    ? (t.members ?? [])
        .filter((m) => !state.members.includes(m.id) && state.members.length < TALK_MOST)
        .map((m) => ({
          key: `c${m.id}`,
          name: `${aiNameOf(m.provider)}, ${t.rec.name(m.title)}`,
          face: <Face who={m} />,
          who: { chatId: m.id },
        }))
    : [
        ...t.guests
          .filter(
            (g) =>
              t.canAnswer(g) &&
              !here.some((m) => m.provider === g.provider) &&
              here.filter((m) => m.provider !== 'api' && m.id !== state.chatId).length < 2,
          )
          .map((g) => ({
            key: g.key,
            name: g.provider === 'claude' ? g.label.replace(' · ', ', ') : aiNameOf(g.provider),
            face: <Face who={g} />,
            who: { provider: g.provider, claudeAccount: g.claudeAccount },
          })),
        ...t.profiles
          .filter((p) => !here.some((m) => m.profileId === p.id) && here.length < 8)
          .map((p) => ({
            key: p.id,
            name: p.name,
            face: <Face profile={p} />,
            who: { provider: 'api' as const, profileId: p.id },
          })),
      ];
  if (!can.length || state.concluding) return null;
  return (
    <div className="talk-add">
      <Button
        kind="quiet"
        size="sm"
        icon={open ? 'chevronDown' : 'plus'}
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        testId="huddle-add"
      >
        {t.inFolder ? 'Add a chat' : 'Add an AI'}
      </Button>
      {open && (
        <>
          <p className="tu-hint">
            It hears the question and where the others are
            {t.running ? ', from the next round on' : ' once you write below'}.
          </p>
          <div className="talk-add-list" role="group" aria-label="Who can join">
            {can.map((c) => (
              <button
                key={c.key}
                type="button"
                disabled={t.joining}
                onClick={() => void t.join(c.who).then((ok) => ok && setOpen(false))}
                data-testid={`huddle-add-${c.key}`}
              >
                {c.face}
                <span>{c.name}</span>
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

/** A mockup, a document or a picture one of them made, opened here. */
export function MadeFiles({ t, state }: { t: Talk; state: HuddleState }) {
  const newest = useNewest();
  const [viewed, setViewed] = useState<{ file: HuddleFile; preview: FilePreview } | null>(null);
  const show = (file: HuddleFile) => {
    const still = newest();
    void unwrap(api.huddle.filePreview({ id: state.id, path: file.path }))
      .then((preview) => still() && setViewed({ file, preview }))
      .catch(t.report);
  };
  if (!t.made.length) return null;
  const by = (f: HuddleFile) => (f.by.length ? f.by.map((m) => t.nameOf(m)).join(', ') : 'In its Downloads folder');
  return (
    <Section title="What they made" testId="huddle-files">
      <Card>
        {t.made.map((f) => (
          <Row
            key={f.path}
            icon={/\.(png|jpe?g|gif|webp|svg)$/i.test(f.name) ? 'image' : 'file'}
            title={t.rec.path(f.name)}
            subtitle={`${by(f)}, ${formatWhen(f.modifiedAt.replace('T', ' ').slice(0, 19))}`}
            chevron
            onClick={() => show(f)}
            testId={`huddle-file-${f.name}`}
          />
        ))}
      </Card>
      {viewed && (
        <LinkFromContext.Provider value={viewed.file.path}>
          <FullView
            key={viewed.file.path}
            name={t.rec.path(viewed.file.name)}
            size={fileSize(viewed.preview.size)}
            preview={viewed.preview}
            onError={t.report}
            onClose={() => {
              newest();
              setViewed(null);
            }}
            actions={
              <>
                {opensInApp(viewed.file.name) && (
                  <Button
                    kind="quiet"
                    size="sm"
                    icon="external"
                    onClick={() =>
                      void unwrap(api.huddle.fileOpen({ id: state.id, path: viewed.file.path })).catch(t.report)
                    }
                    testId="huddle-file-open"
                  >
                    Open
                  </Button>
                )}
                <Button
                  kind="quiet"
                  size="sm"
                  icon="folder"
                  onClick={() =>
                    void unwrap(api.huddle.fileReveal({ id: state.id, path: viewed.file.path })).catch(t.report)
                  }
                  testId="huddle-file-reveal"
                >
                  Show in folder
                </Button>
              </>
            }
          />
        </LinkFromContext.Provider>
      )}
    </Section>
  );
}

/** The place to join in: read at the start of the next round, or what gets them going again. */
export function Say({ t, state, count }: { t: Talk; state: HuddleState; count: number }) {
  const base = useId();
  const filePick = useRef<HTMLInputElement>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  const [told, setTold] = useState(false);
  useEffect(() => {
    if (!told) return;
    const timer = window.setTimeout(() => setTold(false), 6000);
    return () => window.clearTimeout(timer);
  }, [told]);
  // As tall as what is in it, up to a few lines.
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 180)}px`;
  }, [t.text]);
  const off = Boolean(state.concluding);
  const send = () => {
    const was = t.running;
    void t.send().then((ok) => {
      if (ok) setTold(was);
      box.current?.focus();
    });
  };
  return (
    <section className="talk-say" aria-labelledby={`${base}h`}>
      <h2 className="tu-h" id={`${base}h`}>
        {t.running ? `Say something to ${NUMBER[count] ?? 'all of them'}` : 'Keep talking'}
      </h2>
      <FileChips files={t.files} onRemove={(i) => t.setFiles((cur) => cur.filter((_, j) => j !== i))} />
      <div className="talk-box">
        <button
          type="button"
          aria-label="Add files or pictures"
          title="Add files or pictures"
          onClick={() => filePick.current?.click()}
          data-testid="huddle-attach"
        >
          <Icon name="plus" size={18} />
        </button>
        <input
          ref={filePick}
          type="file"
          multiple
          hidden
          onChange={(e) => {
            t.addFiles(e.target.files);
            e.target.value = '';
          }}
        />
        <textarea
          ref={box}
          rows={1}
          value={t.text}
          aria-labelledby={`${base}h`}
          placeholder={
            t.running
              ? 'For example: most people open the app once a day'
              : 'They go on with everything they said so far'
          }
          onChange={(e) => t.setText(e.target.value)}
          onPaste={t.onPaste}
          onKeyDown={(e) => {
            if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return;
            e.preventDefault();
            if (!off) send();
          }}
          data-testid="huddle-topic"
        />
        <button
          type="button"
          className="talk-send"
          aria-label={t.running ? 'Send to them' : 'Keep talking'}
          disabled={!t.text.trim() || t.tooLong || t.sending || off}
          onClick={send}
          data-testid="huddle-start"
        >
          <Icon name="send" size={17} />
        </button>
      </div>
      <Length n={t.text.trim().length} tooLong={t.tooLong} running />
      <p className="tu-hint" role="status">
        {off
          ? 'You can write again when the answer is there.'
          : told
            ? 'They read it at the start of the next round.'
            : ''}
      </p>
    </section>
  );
}

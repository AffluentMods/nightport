// "Talk it over" before it starts: the question, who joins, and everything else under More choices.
import { useId, useRef, useState, type ReactNode } from 'react';
import type { Chat, Project, ProjectFolder } from '../../../electron/shared/types';
import { HUDDLE_TEXT_MAX } from '../../../electron/shared/types';
import { HUDDLE_LIMIT_MS, guestModelKey, type HuddleGuest } from '../../../electron/chat/huddle';
import { blockedBy, useReadiness } from '../../aiReady';
import { Button, Card, ChoiceCard, Field, Fold, Icon, Page, Row, Segments, Select, Switch, TextArea } from '../../ui';
import { Face } from './Face';
import { FileChips } from './FileChips';
import { aiName, aiNameOf } from './names';
import { ProjectChip } from './ProjectChip';
import { SeatPanel, useSeatInfo, type Seat } from './seats';
import { lengthWords, type Talk } from './useTalk';

const MINUTES = HUDDLE_LIMIT_MS / 60_000;

/** When it stops by itself. */
const STOPS: { value: '' | '1' | '3'; label: string }[] = [
  { value: '', label: `${MINUTES} minutes` },
  { value: '3', label: '3 rounds' },
  { value: '1', label: '1 round, each says it once' },
];

/** Cards shown before the rest of my own models fold away. */
const CARDS_MOST = 6;

export interface TalkSetupProps {
  t: Talk;
  projects: readonly Project[];
  /** The chats and folders that can be brought along. */
  chats: readonly Chat[];
  folders: readonly ProjectFolder[];
  /** Null where it can't be changed: the chat's own project, or a folder's. */
  projectId: number | null;
  onProject?(id: number | null): void;
  /** What is brought along: '' for nobody, `c12` for a chat, `f3` for a folder. */
  bring: string;
  onBring(value: string): void;
  /** Sign in to an AI. */
  onConnect?(): void;
  onBack?(): void;
}

export function TalkSetup({
  t,
  projects,
  chats,
  folders,
  projectId,
  onProject,
  bring,
  onBring,
  onConnect,
  onBack,
}: TalkSetupProps) {
  const base = useId();
  const readiness = useReadiness();
  const filePick = useRef<HTMLInputElement>(null);
  const [panel, setPanel] = useState<number | null>(null);
  const { rec, chat, folder } = t;

  const ownSeats: Seat[] = (folder ? t.inRoom : chat ? [chat] : []).map((c) => ({
    id: c.id,
    provider: c.provider,
    claudeAccount: c.claudeAccount,
    codexAccount: c.codexAccount,
    profileId: c.profileId,
    model: c.model,
    effort: c.effort,
    permissionMode: c.permissionMode,
  }));
  const guestSeats = folder
    ? []
    : t.guests.flatMap((g, i) =>
        g.on
          ? [
              {
                guestOf: g,
                seat: {
                  id: -1 - i,
                  guest: true,
                  provider: g.provider,
                  claudeAccount: g.claudeAccount,
                  profileId: null,
                  permissionMode: 'auto' as const,
                  model: t.guestModels[guestModelKey(g)]?.model ?? null,
                  effort: t.guestModels[guestModelKey(g)]?.effort ?? null,
                } satisfies Seat,
              },
            ]
          : [],
      );
  const seats: { seat: Seat; name: string; guestOf?: HuddleGuest }[] = [
    ...ownSeats.map((seat) => ({
      seat,
      name: folder || seat.id !== chat?.id ? t.nameOf(seat.id) : aiName(chat, t.profileById),
    })),
    ...guestSeats.map(({ guestOf, seat }) => ({ seat, guestOf, name: guestName(guestOf, t.guests) })),
  ];
  const info = useSeatInfo(
    seats.map((s) => s.seat),
    'setup',
  );

  const profileCards = t.profiles.filter((p) => p.id !== chat?.profileId);
  const roomFor = Math.max(0, CARDS_MOST - t.guests.length - (chat ? 1 : 0));
  // The ones that join are always in sight.
  const upFront = profileCards.filter((p, i) => i < roomFor || t.profileIds.includes(p.id));
  const folded = profileCards.filter((p) => !upFront.includes(p));

  const check = (on: boolean) => (on ? <Icon name="check" size={16} className="tu-picked" /> : null);
  const profileCard = (p: (typeof profileCards)[number]) => {
    const on = t.profileIds.includes(p.id);
    return (
      <ChoiceCard
        key={p.id}
        multi
        leading={<Face profile={p} />}
        title={p.name}
        subtitle={t.profileRoles[p.id]?.name ?? p.model}
        trailing={check(on)}
        selected={on}
        disabled={!on && t.full}
        onClick={() => t.toggleProfile(p.id)}
        testId={`huddle-profile-${p.id}`}
      />
    );
  };
  const guestCard = (g: HuddleGuest): ReactNode => {
    const name = guestName(g, t.guests);
    if (!t.canAnswer(g)) {
      const missing = blockedBy(readiness, g, '')?.why === 'missing';
      return (
        <div key={g.key} className="ui-choice tu-out" data-testid={`huddle-guest-${g.key}`}>
          <Face who={g} dim />
          <span className="ui-choice-text">
            <span className="ui-choice-title">{name}</span>
            <span className="ui-choice-sub">{missing ? 'Not set up on this computer' : 'Signed out'}</span>
          </span>
          {onConnect && (
            <Button size="sm" onClick={onConnect} aria-label={`${missing ? 'Set up' : 'Sign in to'} ${name}`}>
              {missing ? 'Set up' : 'Sign in'}
            </Button>
          )}
        </div>
      );
    }
    return (
      <ChoiceCard
        key={g.key}
        multi
        leading={<Face who={g} />}
        title={name}
        subtitle="Your plan"
        trailing={check(g.on)}
        selected={g.on}
        disabled={!g.on && t.full}
        onClick={() => t.toggleSub(g.key)}
        testId={`huddle-guest-${g.key}`}
      />
    );
  };

  const canBring = chats.filter((c) => ['claude', 'codex', 'gemini', 'api'].includes(c.provider) && !c.helperOf);
  const inProject = new Map<number, Chat[]>();
  for (const c of canBring) inProject.set(c.projectId, [...(inProject.get(c.projectId) ?? []), c]);
  const count = folder ? t.pickedIds.length : t.invited + (chat ? 1 : 0);
  const n = t.text.trim().length;
  const start = () => void t.send();

  return (
    <Page
      title="Talk it over"
      subtitle="Ask something worth a second opinion."
      testId="huddle"
      {...(onBack ? { back: { label: 'Team up', onClick: onBack } } : {})}
    >
      <div className="talk-setup" data-testid="huddle-setup" onDragOver={(e) => e.preventDefault()} onDrop={t.onDrop}>
        <Field label="What should they agree on?" htmlFor={`${base}q`}>
          <TextArea
            id={`${base}q`}
            value={t.text}
            autoFocus
            placeholder="For example: should the app keep forecasts for 6 hours or a whole day?"
            onChange={(e) => t.setText(e.target.value)}
            onPaste={t.onPaste}
            onKeyDown={(e) => {
              if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return;
              e.preventDefault();
              start();
            }}
            testId="huddle-topic"
          />
          <FileChips files={t.files} onRemove={(i) => t.setFiles((cur) => cur.filter((_, j) => j !== i))} />
          <div className="talk-under">
            <Button kind="quiet" size="sm" icon="plus" onClick={() => filePick.current?.click()} testId="huddle-attach">
              Add files or pictures
            </Button>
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
            <Length n={n} tooLong={t.tooLong} running={false} />
          </div>
        </Field>

        <section aria-labelledby={`${base}w`} data-testid="huddle-who">
          <h2 className="tu-h" id={`${base}w`}>
            Who joins
          </h2>
          <div className="talk-who">
            {folder ? (
              (t.members ?? []).map((m) => {
                const on = t.picked.has(m.id);
                return (
                  <ChoiceCard
                    key={m.id}
                    multi
                    leading={<Face who={m} />}
                    title={rec.name(m.title)}
                    subtitle={[aiName(m, t.profileById), m.teamRoleName].filter(Boolean).join(', ')}
                    trailing={check(on)}
                    selected={on}
                    disabled={!on && t.full}
                    onClick={() => t.togglePicked(m.id)}
                    testId={`huddle-member-${m.id}`}
                  />
                );
              })
            ) : (
              <>
                {chat && (
                  <div className="ui-choice tu-lead" data-testid="huddle-lead">
                    <Face who={chat} />
                    <span className="ui-choice-text">
                      <span className="ui-choice-title">{rec.name(chat.title)}</span>
                      <span className="ui-choice-sub">
                        {aiName(chat, t.profileById)}, this chat, with what it knows
                      </span>
                    </span>
                  </div>
                )}
                {t.guests.map(guestCard)}
                {upFront.map(profileCard)}
              </>
            )}
          </div>
          {!folder && folded.length > 0 && (
            <Fold summary={`More of your AIs (${folded.length})`} className="talk-more-ais">
              <div className="talk-who">{folded.map(profileCard)}</div>
            </Fold>
          )}
          {folder && t.members && t.members.length < 2 && (
            <p className="tu-hint">This folder needs at least two chats to talk something over.</p>
          )}
          {t.crewNote && (
            <p className="tu-hint" role="status">
              {t.crewNote}
            </p>
          )}
        </section>

        <Fold
          summary="More choices: how long, one plays the critic, bring a chat along"
          className="talk-more"
          testId="huddle-more"
        >
          <Card>
            <Row
              className="tu-choice"
              title="What they do"
              subtitle={
                t.mode === 'plan'
                  ? 'They only plan, and change nothing. When they agree, you press once and the work starts.'
                  : 'They give you one answer. They can look things up and try things as they go.'
              }
              trailing={
                <Segments
                  label="What they do"
                  value={t.mode}
                  onChange={t.setMode}
                  options={[
                    { value: 'talk', label: 'Answer', testId: 'huddle-mode-talk' },
                    { value: 'plan', label: 'Plan, then work', testId: 'huddle-mode-plan' },
                  ]}
                  testId="huddle-mode"
                />
              }
            />
            <Row
              className="tu-choice"
              title="One of them disagrees on purpose"
              subtitle="Finds weak spots"
              trailing={<Switch label="Critic" checked={t.critic} onChange={t.setCritic} testId="huddle-critic" />}
            />
            <Row
              className="tu-choice"
              title={<label htmlFor={`${base}s`}>Stop after</label>}
              subtitle="They also stop as soon as they agree"
              trailing={
                <Select
                  id={`${base}s`}
                  value={t.stops}
                  onChange={(e) => t.setStops(e.target.value as '' | '1' | '3')}
                  data-testid="huddle-stops"
                >
                  {STOPS.map((s) => (
                    <option key={s.value} value={s.value}>
                      {s.label}
                    </option>
                  ))}
                </Select>
              }
            />
            <Row
              className="tu-choice"
              title={<label htmlFor={`${base}b`}>Bring a chat along</label>}
              subtitle="It joins with what it knows, and writes the answer"
              trailing={
                <Select
                  id={`${base}b`}
                  value={bring}
                  onChange={(e) => onBring(e.target.value)}
                  data-testid="huddle-bring"
                >
                  <option value="">Nobody, all start fresh</option>
                  {/* The one it was opened with, when the list doesn't hold it. */}
                  {chat && !canBring.some((c) => c.id === chat.id) && (
                    <option value={`c${chat.id}`}>{rec.name(chat.title)}</option>
                  )}
                  {[...inProject].map(([pid, list]) => (
                    <optgroup key={pid} label={rec.name(projects.find((p) => p.id === pid)?.name ?? 'Chats')}>
                      {list.map((c) => (
                        <option key={c.id} value={`c${c.id}`}>
                          {rec.name(c.title)}
                        </option>
                      ))}
                    </optgroup>
                  ))}
                  {folders.length > 0 && (
                    <optgroup label="Every chat of a folder">
                      {folders.map((f) => (
                        <option key={f.id} value={`f${f.id}`}>
                          {rec.name(f.name)}
                        </option>
                      ))}
                    </optgroup>
                  )}
                </Select>
              }
            />
            {!folder && t.crews.length > 0 && (
              <Row
                className="tu-choice"
                title="A crew you saved"
                subtitle="Exactly its models join"
                trailing={
                  <div className="talk-crews" role="group" aria-label="Crews">
                    {t.crews.map((crew) => {
                      const targets = t.crewTargets(crew.profileIds);
                      const on =
                        targets.length > 0 &&
                        targets.length === t.invited &&
                        targets.every((p, i) => t.profileIds[i] === p);
                      return (
                        <Button
                          key={crew.id}
                          size="sm"
                          aria-pressed={on}
                          icon={on ? 'check' : undefined}
                          disabled={!targets.length}
                          onClick={() => t.applyCrew(crew.name, crew.profileIds, crew.roles)}
                          testId={`huddle-crew-${crew.id}`}
                        >
                          {crew.name} ({targets.length})
                        </Button>
                      );
                    })}
                  </div>
                }
              />
            )}
          </Card>
          {seats.length > 0 && (
            <>
              <h3 className="tu-h3">Their models</h3>
              <Card testId="huddle-models">
                {seats.map(({ seat, name, guestOf }) => {
                  const used = info.used(seat);
                  const open = panel === seat.id;
                  return (
                    <div key={seat.id} className="seat-row">
                      <Row
                        leading={<Face who={seat} />}
                        title={name}
                        subtitle={
                          <span data-testid="huddle-usage-item">
                            {info.modelName(seat)}
                            {used !== null && `, ${used}% of its plan used`}
                          </span>
                        }
                        trailing={
                          <Button
                            size="sm"
                            aria-expanded={open}
                            aria-label={open ? `Close ${name}` : `Change the model of ${name}`}
                            onClick={() => setPanel(open ? null : seat.id)}
                            testId={`huddle-model-${seat.id}`}
                          >
                            {open ? 'Close' : 'Change'}
                          </Button>
                        }
                      />
                      {open && (
                        <SeatPanel
                          seat={seat}
                          who={name}
                          info={info}
                          onPick={(pick) => {
                            if (guestOf)
                              t.pickGuestModel(guestOf, {
                                model: pick.model !== undefined ? pick.model : seat.model,
                                effort: pick.effort !== undefined ? pick.effort : seat.effort,
                              });
                            else t.setSeat(seat.id, pick);
                          }}
                        />
                      )}
                    </div>
                  );
                })}
              </Card>
            </>
          )}
        </Fold>

        <div className="tu-go">
          {onProject ? (
            <ProjectChip
              projects={projects}
              value={projectId}
              onChange={onProject}
              none="No project"
              testId="huddle-project"
            />
          ) : (
            <span className="tu-hint">
              {folder
                ? `From the folder ${rec.name(folder.name)}`
                : chat
                  ? `From the chat ${rec.name(chat.title)}`
                  : ''}
            </span>
          )}
          <span className="tu-go-why" role="status" data-testid="huddle-setup-blocker">
            {t.notYet ? whyNot(t) : ''}
          </span>
          <Button
            kind="main"
            size="lg"
            disabled={!t.text.trim() || t.tooLong || t.sending || t.notYet !== null}
            onClick={start}
            testId="huddle-start"
          >
            {t.sending ? 'Starting' : 'Start talking'}
          </Button>
        </div>
        <p className="visually-hidden" role="status" data-testid="huddle-who-count">
          {count} joining
        </p>
      </div>
    </Page>
  );
}

/** Two are needed: when only one can answer, that is what is said. */
function whyNot(t: Talk): string {
  if (t.start?.kind !== 'fresh') return t.notYet ?? '';
  const can = t.guests.filter((g) => t.canAnswer(g));
  if (can.length + t.profiles.length < 2)
    return can.length === 1
      ? `Two are needed. Only ${aiNameOf(can[0]!.provider)} can answer now.`
      : 'Two are needed. Sign in to them first.';
  return t.notYet ?? '';
}

/** Claude, or Claude with the account's name when there are two to pick from. */
function guestName(g: HuddleGuest, all: readonly HuddleGuest[]): string {
  const two = all.filter((x) => x.provider === g.provider).length > 1;
  return two ? g.label.replace(' · ', ', ') : aiNameOf(g.provider);
}

export function Length({ n, tooLong, running }: { n: number; tooLong: boolean; running: boolean }) {
  if (n <= HUDDLE_TEXT_MAX * 0.8) return null;
  return (
    <p
      className={`tu-length${tooLong ? ' over' : ''}`}
      role={tooLong ? 'alert' : undefined}
      data-testid="huddle-length"
    >
      {tooLong
        ? lengthWords(n, running)
        : `${n.toLocaleString('en-US')} of ${HUDDLE_TEXT_MAX.toLocaleString('en-US')} characters`}
    </p>
  );
}

// Settings, Your phone: three steps beside one code, the phones that are connected, and what they may do from
// elsewhere. The phone talks to this computer over my own network, and each phone keeps keys of its own.
import { useEffect, useRef, useState } from 'react';
import type { LinkPairing, LinkStatus, TypedPairingView } from '../../../electron/shared/types';
import { api, unwrap } from '../../api';
import { AccountSettings } from '../../components/AccountSettings';
import { LoadFailed } from '../../components/LoadFailed';
import { PhoneSettings } from '../../components/PhoneSettings';
import { useRedactor } from '../../recording';
import { isRemote } from '../../remote/bridge';
import { Button, Card, confirmDialog, Fold, Row, Section, Select, StateMark, Switch, Tag } from '../../ui';
import { OnYourComputer, Over, Setting, wordsOf, type SettingsContext } from '../parts';
import { PairHelpDialog } from '../popups/PairHelpDialog';
import { Head } from './Head';
import { endedWords, LetItIn, TypedCode } from './TypedCode';

/** What stands in for one of this computer's addresses while names are hidden. */
const HIDDEN_HOST = '(hidden)';
const GET_APP = 'https://nightport.affluentlabs.dev/download';

const when = (t: number) =>
  new Date(t).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;

interface Pairing {
  data: LinkPairing;
  /** The phones there were before: one more means it worked. */
  before: Set<string>;
}

export function PhonePage(ctx: SettingsContext) {
  const { store, desktop, keepAwake, toggleKeepAwake, onError } = ctx;
  const here = desktop && !isRemote;
  return (
    <div className="sp-parts" data-testid="phone-section">
      <Head title="Your phone" sub="See what your AIs do, and answer them from the sofa." />
      {here ? <Link onError={onError} /> : <OnYourComputer what="Phones are connected and removed" />}
      {here && (
        <Card>
          <Setting
            id="set-awake"
            icon="bolt"
            title="Keep this computer awake while an AI works"
            subtitle="If it sleeps, the work pauses and your phone can not reach it"
            trailing={
              <Switch
                checked={keepAwake.enabled}
                onChange={toggleKeepAwake}
                label="Keep this computer awake while an AI works"
                testId="keep-awake"
              />
            }
          />
        </Card>
      )}
      {here && (
        <div id="set-away" className="sp-old">
          <Away onError={onError} />
        </div>
      )}
      {here && store.edition === 'private' && (
        <div id="settings-phone-access" className="sp-old">
          <PhoneSettings onError={onError} />
        </div>
      )}
    </div>
  );
}

function Link({ onError }: { onError(message: string): void }) {
  const r = useRedactor();
  const [status, setStatus] = useState<LinkStatus | null>(null);
  const [failed, setFailed] = useState(false);
  const [again, setAgain] = useState(0);
  const [pairing, setPairing] = useState<Pairing | null>(null);
  /** The short code to type and the question that follows it; null where this build has none. */
  const [typed, setTyped] = useState<TypedPairingView | null>(null);
  const typing = useRef(false);
  const [busy, setBusy] = useState(false);
  /** The id of the phone that was just let in. */
  const [joined, setJoined] = useState<string | null>(null);
  /** I was asked whether it is an old one, and keep both. */
  const [keptBoth, setKeptBoth] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [copied, setCopied] = useState<string | null>(null);
  const [helping, setHelping] = useState(false);
  /** The square code I want to see although names are hidden: this one, and no later one. */
  const [seen, setSeen] = useState<string | null>(null);
  /** Try again was pressed and nothing changed. */
  const [still, setStill] = useState(0);
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
      // The letters stop working when nobody looks at them any more.
      if (typing.current) void api.link.hideTyped();
    };
  }, []);
  useEffect(
    () =>
      api.link.onTyped((view) => {
        // A phone may have come or gone, also one from before this code.
        setAgain((n) => n + 1);
        if (!typing.current) return;
        setTyped(view);
        if (view.ask) setHelping(false);
        // A code that works stays in sight.
        if (!view.ended || view.code) return;
        // One code, one phone: the square code went with it.
        setPairing(null);
        // A phone that was let in can still say no: that is the last word then.
        setJoined(view.ended.how === 'connected' ? (view.ended.deviceId ?? null) : null);
      }),
    [],
  );
  // Shown only: what is picked and copied stays the real one.
  const host = (h: string) => (r.on ? HIDDEN_HOST : h);
  const fail = (e: unknown) => onError(wordsOf(e));

  useEffect(() => {
    let on = true;
    const load = () =>
      void unwrap(api.link.status())
        .then((s) => {
          if (!on) return;
          setStatus(s);
          setFailed(false);
        })
        .catch(() => on && setFailed(true));
    load();
    const timer = window.setInterval(load, 4000);
    return () => {
      on = false;
      window.clearInterval(timer);
    };
  }, [again]);
  useEffect(() => {
    if (!pairing) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [pairing]);
  useEffect(() => {
    const added = pairing && status?.devices.find((d) => !pairing.before.has(d.id));
    if (!added) return;
    setPairing(null);
    setHelping(false);
    setJoined(added.id);
  }, [pairing, status]);
  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(null), 1800);
    return () => window.clearTimeout(timer);
  }, [copied]);

  if (!status)
    return (
      <div id="settings-phone" data-testid="desktop-link">
        <Card>
          {failed ? (
            <LoadFailed what="the phone link" onRetry={() => setAgain((n) => n + 1)} />
          ) : (
            <Row title="Looking at your phones" />
          )}
        </Card>
      </div>
    );

  const hideCode = () => {
    setPairing(null);
    setTyped(null);
    if (typing.current) void api.link.hideTyped();
    typing.current = false;
  };
  const setEnabled = (enabled: boolean) => {
    setJoined(null);
    if (!enabled) hideCode();
    return unwrap(api.link.setEnabled({ enabled })).then(
      (s) => {
        setStatus(s);
        return s;
      },
      (e: unknown) => {
        fail(e);
        return null;
      },
    );
  };
  /** One press: lets phones connect when that was off, waits until this computer listens, and shows the code. */
  const showCode = async () => {
    setBusy(true);
    setJoined(null);
    try {
      // On already, but nothing listens: this tries again.
      let s = status.enabled && status.listening ? status : await setEnabled(true);
      for (let i = 0; s && !s.listening && !s.problem && i < 20 && live.current; i++) {
        await new Promise((ok) => window.setTimeout(ok, 250));
        s = await unwrap(api.link.status());
        if (live.current) setStatus(s);
      }
      if (!s?.listening || !live.current) return;
      const before = new Set(s.devices.map((d) => d.id));
      const data = await unwrap(api.link.pair());
      if (!live.current) return void (data.typed && api.link.hideTyped());
      typing.current = data.typed !== undefined;
      setTyped(data.typed ?? null);
      setPairing({ data, before });
    } catch (e) {
      fail(e);
    } finally {
      if (live.current) setBusy(false);
    }
  };
  /** The network of before is back, or the other program is closed. */
  const tryAgain = async () => {
    setBusy(true);
    const s = await setEnabled(true);
    if (!live.current) return;
    setStill((n) => (s && !s.listening ? n + 1 : 0));
    setBusy(false);
  };
  const usePort = async () => {
    const at = status.portTaken;
    if (!at) return;
    const phones = status.devices.length;
    const ok = await confirmDialog({
      title: 'Use another port?',
      body: [
        phones === 0
          ? 'A computer that reads this one does not know the new port. Invite it again afterwards.'
          : `${phones === 1 ? 'Your phone knows' : `Your ${phones} phones know`} only the old one. Connect ${phones === 1 ? 'it' : 'each of them'} again with a new code, which shows next. ${phones === 1 ? 'It takes its' : 'They take their'} old place in the list.`,
        'If your computer asks about the network, press Allow.',
        `If you opened port ${at.port} by hand in a firewall, open the new one there too. This page shows it.`,
        ...(at.relay ? ['Away from home nothing changes.'] : []),
      ].join(' '),
      confirm: 'Use another port',
    });
    if (!ok || !live.current) return;
    setBusy(true);
    try {
      const s = await unwrap(api.link.usePort());
      if (!live.current) return;
      setStatus(s);
      setStill(0);
      if (s.listening && phones > 0) await showCode();
    } catch (e) {
      fail(e);
    } finally {
      if (live.current) setBusy(false);
    }
  };
  const remove = async (id: string, name: string) => {
    const ok = await confirmDialog({
      title: `Remove "${r.name(name)}"?`,
      body: 'It is cut off at once and its keys stop working. To use it again, connect it again with a new code.',
      confirm: 'Remove phone',
      danger: true,
    });
    if (!ok) return;
    if (id === joined) setJoined(null);
    await unwrap(api.link.revoke({ id })).then(setStatus).catch(fail);
  };
  const copy = (what: string, value: string) =>
    void navigator.clipboard.writeText(value).then(
      () => setCopied(what),
      () => onError('It could not be copied.'),
    );

  const left = pairing ? Math.max(0, Math.ceil((pairing.data.expiresAt - now) / 1000)) : 0;
  const over = pairing !== null && left === 0;
  const code = pairing?.data;
  // Only while it is in the list: a phone whose key never arrived leaves it by itself.
  const connected = status.devices.find((d) => d.id === joined);
  // The same name, and the phone can't show that it is the same one: I say, nothing goes by itself.
  const older =
    connected && connected.id !== keptBoth ? status.devices.filter((d) => connected.older?.includes(d.id)) : [];
  const oldOne = older.at(-1);
  /** Two phones of one name are told apart by both dates. */
  const dates = (d: LinkStatus['devices'][number]) => {
    const seen = d.lastSeen ? `Last seen ${when(d.lastSeen)}` : null;
    const since = `Connected ${when(d.created)}`;
    if (!status.devices.some((o) => o.id !== d.id && o.name === d.name)) return seen ?? since;
    return `${since}. ${seen ?? 'Not used yet'}`;
  };
  /** It is on and nothing listens: no switch says "on" then. */
  const broken = status.enabled && !status.listening && status.problem !== null;
  const covered = r.on && code !== undefined && seen !== code.code;
  const ended = typed?.ended ? endedWords(typed.ended, r.name(typed.ended.name)) : null;

  return (
    <div id="settings-phone" className="sp-parts" data-testid="desktop-link">
      {broken && (
        <Card tone="warn">
          <div data-testid="link-broken">
            <Setting
              leading={<StateMark state="failed" glyphOnly />}
              title="Your phone can not connect just now"
              subtitle={<span data-testid="link-problem">{r.text(status.problem!)}</span>}
            />
            <div className="sp-pad sp-buttons">
              <Button kind="main" size="sm" disabled={busy} onClick={() => void tryAgain()} testId="link-try-again">
                {busy ? 'Trying' : 'Try again'}
              </Button>
              {status.portTaken && (
                <Button size="sm" disabled={busy} onClick={() => void usePort()} testId="link-use-port">
                  Use another port
                </Button>
              )}
              <span className="sp-note" role="status" data-testid="link-still">
                {still > 0 && !busy ? `Tried again${still > 1 ? ` (${still} times)` : ''}. It is still the same.` : ''}
              </span>
            </div>
          </div>
        </Card>
      )}
      <div id="set-pair">
        <Card padded className="sp-pair">
          <div className="sp-pair-code" data-testid="link-qr">
            {code && !over ? (
              <>
                <img
                  src={code.qr}
                  alt="The code to scan with the Nightport app"
                  width={172}
                  height={172}
                  className={covered ? 'recording-cover' : undefined}
                />
                {covered && (
                  <p className="sp-note" data-testid="link-covered">
                    Hidden while names are hidden.{' '}
                    <button
                      type="button"
                      className="sp-link"
                      onClick={() => setSeen(code.code)}
                      data-testid="link-uncover"
                    >
                      Show it
                    </button>
                  </p>
                )}
                {typed && <TypedCode view={typed} host={host} busy={busy} onNew={() => void showCode()} />}
                <Button size="sm" onClick={() => copy('link', code.url)} testId="link-copy-url">
                  {copied === 'link' ? 'Copied' : 'Copy link'}
                </Button>
              </>
            ) : (
              <div className="sp-pair-empty">
                <Button kind="main" disabled={busy} onClick={() => void showCode()} testId="link-pair">
                  {busy ? 'Making a code' : over ? 'Show a new code' : 'Show the code'}
                </Button>
                <p className="sp-note">{over ? 'The last one is over.' : 'It works once, for ten minutes.'}</p>
              </div>
            )}
          </div>
          <ol className="sp-steps">
            <li>
              <strong>1. Get the Nightport app</strong>
              <span>The steps depend on the kind of phone</span>
              <a className="ui-btn kind-plain size-sm" href={GET_APP} target="_blank" rel="noopener noreferrer">
                Show me how
              </a>
            </li>
            <li>
              <strong>2. Press "Connect to my computer"</strong>
            </li>
            <li>
              <strong>3. Point the phone at this code</strong>
              <span>From inside the Nightport app. Both on the same Wi-Fi</span>
            </li>
          </ol>
        </Card>
        <div className="sp-pair-foot">
          <span role="status">
            {connected ? (
              <span data-testid="link-paired-notice">
                {r.on ? 'Your phone' : connected.name}
                {connected.again
                  ? ' is connected again, in its old place. "Answer from anywhere" is off until you turn it on again.'
                  : ' is connected.'}
              </span>
            ) : status.problem && !broken ? (
              <span className="sp-problem" data-testid="link-problem">
                {r.text(status.problem)}
              </span>
            ) : ended ? (
              <span data-testid="typed-ended">{ended}</span>
            ) : code && !over ? (
              <StateMark state="working" label="Waiting for your phone" compact />
            ) : null}
          </span>
          {/* Its own, out of the status: a clock would be read out every second. */}
          {code && !over && (
            <span className="sp-note" data-testid="link-countdown">
              This code works for {clock(left)}
            </span>
          )}
          <button type="button" className="sp-link" onClick={() => setHelping(true)} data-testid="link-help">
            It does not work
          </button>
        </div>
        {oldOne && (
          <Card>
            <div data-testid="link-older">
              <Setting
                icon="phone"
                title={`"${r.name(oldOne.name)}" is already in the list. Is this the same one?`}
                subtitle={`The old one: ${dates(oldOne).replace(/^C/, 'c').replace('. L', ', l').replace('. N', ', n')}`}
                trailing={
                  <div className="sp-buttons">
                    <Button size="sm" onClick={() => void remove(oldOne.id, oldOne.name)} testId="link-older-remove">
                      Remove the old one
                    </Button>
                    <Button size="sm" kind="quiet" onClick={() => setKeptBoth(joined)} testId="link-older-keep">
                      Keep both
                    </Button>
                  </div>
                }
              />
            </div>
          </Card>
        )}
        {code && !over && (
          <Fold summary={typed ? 'Older phone app' : 'Type it in instead'} testId="link-manual">
            <dl className="sp-facts">
              <div>
                <dt>Address</dt>
                <dd>
                  <code data-testid="link-address">
                    {r.on ? HIDDEN_HOST : code.hosts.map((h) => `${h}:${code.port}`).join(', ')}
                  </code>
                </dd>
              </div>
              {(
                [
                  ['code', 'Code', code.code],
                  ['fingerprint', 'Fingerprint', code.fingerprint],
                ] as const
              ).map(([id, label, value]) => (
                <div key={id}>
                  <dt>{label}</dt>
                  <dd>
                    <code className="recording-cover sp-break" data-testid={`link-${id}`}>
                      {value}
                    </code>
                    <Button
                      kind="quiet"
                      size="sm"
                      onClick={() => copy(id, value)}
                      aria-label={`Copy the ${id}`}
                      testId={`link-copy-${id}`}
                    >
                      {copied === id ? 'Copied' : 'Copy'}
                    </Button>
                  </dd>
                </div>
              ))}
            </dl>
            <div className="sp-buttons">
              <Button size="sm" disabled={busy} onClick={() => void showCode()} testId="link-pair-refresh">
                New code
              </Button>
              <Button size="sm" onClick={hideCode} testId="link-pair-close">
                Hide the code
              </Button>
            </div>
          </Fold>
        )}
      </div>

      <div id="set-phones">
        <Section title="Connected phones" card testId="link-devices">
          {status.devices.length === 0 && <Row icon="phone" title="None yet" />}
          {status.devices.map((d) => (
            <div key={d.id} className="sp-setting" data-testid={`link-device-${d.id}`}>
              <Setting
                icon="phone"
                title={r.name(d.name)}
                subtitle={dates(d)}
                trailing={
                  <Button
                    size="sm"
                    onClick={() => void remove(d.id, d.name)}
                    aria-label={`Remove ${r.name(d.name)}`}
                    testId={`link-revoke-${d.id}`}
                  >
                    Remove
                  </Button>
                }
              />
              <Setting
                title="Answer from anywhere"
                subtitle={
                  d.again
                    ? 'Off since this phone was connected again. On, it may say yes also when it is not on your Wi-Fi'
                    : 'It may say yes also when it is not on your Wi-Fi. It can always say no'
                }
                trailing={
                  <Switch
                    checked={d.approveRemote}
                    onChange={(on) =>
                      void unwrap(api.link.setApproveRemote({ id: d.id, on }))
                        .then(setStatus)
                        .catch(fail)
                    }
                    label={`${r.name(d.name)} may answer from anywhere`}
                    testId={`link-approve-${d.id}`}
                  />
                }
              />
            </div>
          ))}
        </Section>
      </div>

      <Card>
        <Setting
          title="Let your phone connect"
          subtitle={
            broken
              ? 'Not working just now. The top of this page says why'
              : status.enabled
                ? 'Off cuts every phone off until it is on again. They stay in the list'
                : 'Off. Showing the code turns it on'
          }
          trailing={
            broken ? (
              <Button size="sm" onClick={() => void setEnabled(false)} testId="link-turn-off">
                Turn off
              </Button>
            ) : (
              <Switch
                id="link-enabled"
                checked={status.enabled}
                onChange={(on) => void setEnabled(on)}
                label="Let your phone connect"
                testId="link-enabled"
              />
            )
          }
        />
        <Setting
          title="Which network your phone uses"
          subtitle={
            status.listen === 'all' ? (
              <span data-testid="link-all-note">
                Every network this computer is on, now and later (a VPN or hotspot you join too). Phones still need
                their key, but pick one if you can
              </span>
            ) : status.enabled ? (
              <span data-testid="link-status">
                {status.listening
                  ? r.on
                    ? 'Listening. Its address is hidden while names are hidden'
                    : `Listening on ${status.host === '0.0.0.0' ? 'all networks' : (status.hosts[0] ?? status.host ?? '')}, port ${status.port}`
                  : status.problem
                    ? 'Not listening'
                    : 'Starting'}
              </span>
            ) : (
              'Your home network, unless you pick another'
            )
          }
          trailing={
            <Select
              id="link-listen"
              aria-label="Which network your phone uses"
              value={status.listen ?? ''}
              onChange={(e) => {
                hideCode();
                void unwrap(api.link.setListen({ listen: e.target.value || null }))
                  .then(setStatus)
                  .catch(fail);
              }}
              data-testid="link-listen"
            >
              <option value="">Your home network</option>
              {status.listen &&
                status.listen !== 'all' &&
                !status.addresses.some((a) => a.address === status.listen) && (
                  <option value={status.listen}>{r.on ? 'One that is gone' : `${status.listen} (gone)`}</option>
                )}
              {status.addresses.map((a, i) => (
                <option key={a.address} value={a.address}>
                  {r.on ? `Network ${i + 1}` : `${a.address} (${a.name}${a.tailscale ? ', Tailscale' : ''})`}
                </option>
              ))}
              <option value="all">All networks</option>
            </Select>
          }
        />
      </Card>

      {typed?.ask && (
        <LetItIn
          ask={typed.ask}
          host={host}
          onAnswer={(yes) => void unwrap(api.link.answerTyped({ id: typed.ask!.id, yes })).catch(fail)}
        />
      )}
      {helping && (
        <Over>
          <PairHelpDialog
            status={status}
            onAgain={() => {
              setHelping(false);
              void showCode();
            }}
            onClose={() => setHelping(false)}
          />
        </Over>
      )}
    </div>
  );
}

/** Away from home: the account and the relay in a build that has them, and what there is without. */
function Away({ onError }: { onError(message: string): void }) {
  const [has, setHas] = useState<boolean | null>(null);
  useEffect(() => {
    let live = true;
    void unwrap(api.account.status())
      .then((a) => live && setHas(a.available))
      .catch(() => live && setHas(false));
    return () => {
      live = false;
    };
  }, []);
  if (has !== false) return <AccountSettings onError={onError} />;
  return (
    <div data-testid="cloud-sync-gate">
      <Card>
        <Setting
          icon="external"
          title="Your phone away from home"
          subtitle="It works today when your phone joins your own network, with Tailscale for example: free, no account. A way without that is not ready yet"
          trailing={<Tag>Not yet</Tag>}
        />
      </Card>
    </div>
  );
}

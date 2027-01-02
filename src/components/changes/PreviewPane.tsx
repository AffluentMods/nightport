// "See it running": the page or app beside the chat. The page itself is a view of the window's own, outside this
// document (electron/preview/service.ts). This pane says where it goes, and keeps a picture of it beneath: that view is
// always on top, so it is taken away while a menu or a dialog lies over it, and the picture is there already.
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { HistoryItem, PreviewPlace, PreviewSize, PreviewState } from '../../../electron/shared/types';
import { api, unwrap } from '../../api';
import { localAddresses } from '../../nextSteps';
import { pickWords } from '../../pickWords';
import { useRedactor } from '../../recording';
import { Button, EmptyState, FailedState, Field, Fold, LoadingState, Segments, TextInput } from '../../ui';
import { addToComposer } from '../Composer';
import { Icon } from '../Icon';
import { appendToDraft, chatDraftKey } from '../useDraft';
import './changes.css';

type What = { url: string } | { file: string };

/** What each chat showed last, and the size I picked: for as long as Nightport is open. */
const last = new Map<number, What>();
let lastSize: PreviewSize = 'phone';

const ASK_TO_START = 'Please start the app so I can see it here, and tell me its address on this computer.';
const LOOK_MS = 150;
/** The picture beneath the page is taken again no sooner than this. */
const PICTURE_MS = 400;
/** No menu is smaller than this, so none fits between two of the points that are looked at. */
const POINTS_X = 120;
const POINTS_Y = 44;
const ASK_AGAIN_MS = 3000;
/** A phone's shape: its height for each point of width. */
const PHONE_SHAPE = 2;
const PHONE_WIDEST = 300;
const PHONE_NARROWEST = 230;
const PHONE_EDGE = 8;

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** The addresses on this computer that the chat named, the newest first. */
export function saidAddresses(items: readonly HistoryItem[]): string[] {
  const out = new Set<string>();
  for (let n = items.length - 1; n >= 0 && out.size < 12; n--) {
    const i = items[n]!;
    const text = i.type === 'message' ? i.text : (i.result ?? '');
    for (const a of localAddresses(text.slice(-20_000)).reverse()) out.add(a);
  }
  return [...out].slice(0, 12);
}

/** Something lies over the box: a menu, a dialog, a list. Or the box is partly outside its pane. */
function isCovered(box: HTMLElement): boolean {
  const r = box.getBoundingClientRect();
  const pane = box.closest('.running')?.getBoundingClientRect();
  if (!pane || r.top < pane.top - 1 || r.bottom > pane.bottom + 1 || r.left < pane.left - 1 || r.right > pane.right + 1)
    return true;
  const across = Math.max(1, Math.ceil((r.width - 4) / POINTS_X));
  const down = Math.max(1, Math.ceil((r.height - 4) / POINTS_Y));
  for (let x = 0; x <= across; x++)
    for (let y = 0; y <= down; y++) {
      const top = document.elementFromPoint(
        r.left + 2 + ((r.width - 4) * x) / across,
        r.top + 2 + ((r.height - 4) * y) / down,
      );
      if (top && !box.contains(top) && !top.contains(box)) return true;
    }
  return false;
}

export function PreviewPane({
  chatId,
  items,
  onClose,
  onDevices,
  onError,
}: {
  chatId: number;
  items: readonly HistoryItem[];
  onClose(): void;
  /** Phones and emulators, one step further. */
  onDevices?: (() => void) | undefined;
  onError(message: string): void;
}) {
  const rec = useRedactor();
  const [places, setPlaces] = useState<PreviewPlace[] | null>(null);
  const [state, setState] = useState<PreviewState | null>(null);
  const [size, setSize] = useState<PreviewSize>(lastSize);
  const [pointing, setPointing] = useState(false);
  const [working, setWorking] = useState(false);
  /** What the page looked like a moment ago: always beneath it, for when it has to go. */
  const [picture, setPicture] = useState<string | null>(null);
  const takePicture = useRef<(() => void) | null>(null);
  const [typed, setTyped] = useState('');
  const [typedWrong, setTypedWrong] = useState<string | null>(null);
  /** Said for a moment: a picture was added, a part was pointed at. */
  const [said, setSaid] = useState('');
  const pane = useRef<HTMLElement>(null);
  const room = useRef<HTMLDivElement>(null);
  const slot = useRef<HTMLDivElement>(null);
  const addressId = useId();
  const sizeNow = useRef(size);
  sizeNow.current = size;
  const addresses = useMemo(() => saidAddresses(items), [items]);
  const addressesNow = useRef(addresses);
  addressesNow.current = addresses;
  const addressKey = addresses.join(' ');

  const show = useCallback(
    async (what: What) => {
      const s = await unwrap(api.running.show({ chatId, what, size: sizeNow.current }));
      last.set(chatId, what);
      setState(s);
    },
    [chatId],
  );
  const shown = state !== null;
  const shownNow = useRef(shown);
  shownNow.current = shown;

  useEffect(() => api.running.onState((s) => s.chatId === chatId && shownNow.current && setState(s)), [chatId]);

  // What there is to show, read again when the chat names another address; the first that works opens by itself.
  useEffect(() => {
    let here = true;
    void (async () => {
      try {
        const found = await unwrap(api.running.find({ chatId, said: addressesNow.current }));
        if (!here) return;
        setPlaces(found);
        if (shownNow.current) return;
        const live = found.find((p) => p.kind === 'address' && p.answers);
        const page = found.find((p) => p.kind === 'page' && !p.needsProgram);
        const had = last.get(chatId);
        const first =
          had ?? (live?.kind === 'address' ? { url: live.url } : page?.kind === 'page' ? { file: page.file } : null);
        if (first) await show(first);
      } catch (e) {
        if (!here) return;
        setPlaces((was) => was ?? []);
        onError(errorText(e));
      }
    })();
    return () => {
      here = false;
    };
  }, [chatId, addressKey, show, onError]);
  useEffect(() => () => void api.running.close({ chatId }), [chatId]);

  // Nothing answers there: looked at again quietly, so it shows as soon as the app runs.
  const waitingFor = state?.status === 'failed' && state.why === 'no-answer' ? state.address : null;
  useEffect(() => {
    if (!waitingFor) return;
    let asking = false;
    const timer = setInterval(() => {
      if (asking || document.hidden) return;
      asking = true;
      void api.running
        .find({ chatId, said: [waitingFor] })
        .then((r) => {
          if (r.ok && r.data.some((p) => p.kind === 'address' && p.answers)) void api.running.again({ chatId });
        })
        .finally(() => (asking = false));
    }, ASK_AGAIN_MS);
    return () => clearInterval(timer);
  }, [chatId, waitingFor]);

  // The box takes the room there is, in the shape of what is shown; the page's view is put over it.
  const live = shown && state.status !== 'failed';
  useLayoutEffect(() => {
    const area = room.current;
    const box = slot.current;
    if (!live || !area || !box) {
      void api.running.place({ chatId, size, bounds: null });
      return;
    }
    let sent = '';
    let covered = false;
    let gone = false;
    let takenAt = 0;
    let later: ReturnType<typeof setTimeout> | undefined;
    const cover = (now: boolean) => {
      covered = now;
      takenAt = performance.now();
      void api.running.cover({ chatId, covered: now }).then((r) => {
        if (!gone && r.ok && r.data) setPicture(r.data);
      });
    };
    // Something opened: seen here before it is drawn, so the page is away in time. The timer sees the rest.
    const look = () => {
      if (!covered && isCovered(box)) cover(true);
    };
    const take = () => {
      if (!covered && performance.now() - takenAt > PICTURE_MS) cover(false);
    };
    const pressed = (e: KeyboardEvent) => {
      // Not for every letter I write.
      if (e.ctrlKey || e.metaKey || e.altKey || e.key === 'Enter') take();
    };
    const takeSoon = () => {
      clearTimeout(later);
      later = setTimeout(take, PICTURE_MS + 50);
    };
    takePicture.current = takeSoon;
    const put = () => {
      const w = area.clientWidth;
      const h = area.clientHeight;
      const edge = size === 'phone' ? PHONE_EDGE * 2 : 2;
      // In a low window the phone is cut short rather than made too small to read.
      const width =
        size === 'phone'
          ? Math.min(PHONE_WIDEST, w - edge, Math.max(PHONE_NARROWEST, (h - edge) / PHONE_SHAPE))
          : w - edge;
      const height = size === 'phone' ? Math.min(width * PHONE_SHAPE, h - edge) : h - edge;
      box.style.width = `${Math.max(0, Math.floor(width))}px`;
      box.style.height = `${Math.max(0, Math.floor(height))}px`;
      const r = box.getBoundingClientRect();
      const bounds = {
        x: Math.round(r.left),
        y: Math.round(r.top),
        width: Math.round(r.width),
        height: Math.round(r.height),
        radius: size === 'phone' ? 26 : 8,
      };
      const key = JSON.stringify(bounds);
      if (key !== sent) {
        sent = key;
        void api.running.place({ chatId, size, bounds });
        takeSoon();
      }
      const now = isCovered(box);
      if (now !== covered) cover(now);
    };
    put();
    const seen = new ResizeObserver(put);
    seen.observe(area);
    const timer = setInterval(put, LOOK_MS);
    window.addEventListener('resize', put);
    const opened = new MutationObserver((all) => {
      // An answer being written changes its text many times a second. A menu opened in there takes the keyboard (below).
      const elsewhere = (n: Node) => !(n as Element).closest('.running-room, [data-testid="transcript"]');
      if (all.some((m) => elsewhere(m.target))) look();
    });
    opened.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['class', 'style', 'open', 'hidden'],
    });
    // Sooner still: a dialog takes the keyboard, and Settings says so, before they ask main for anything. Main would
    // answer that first.
    document.addEventListener('focusin', look, true);
    window.addEventListener('nightport:opened', look);
    // I come back from the page, or press something that may open over it: the picture is from now.
    const back = document.documentElement;
    back.addEventListener('pointerenter', take);
    window.addEventListener('pointerdown', take, true);
    window.addEventListener('keydown', pressed, true);
    return () => {
      gone = true;
      takePicture.current = null;
      clearTimeout(later);
      opened.disconnect();
      document.removeEventListener('focusin', look, true);
      window.removeEventListener('nightport:opened', look);
      back.removeEventListener('pointerenter', take);
      window.removeEventListener('pointerdown', take, true);
      window.removeEventListener('keydown', pressed, true);
      seen.disconnect();
      clearInterval(timer);
      window.removeEventListener('resize', put);
      setPicture(null);
      if (covered) void api.running.cover({ chatId, covered: false });
    };
  }, [chatId, live, size]);

  const ready = state?.status === 'ready';
  useEffect(() => {
    if (ready) takePicture.current?.();
  }, [ready, size]);

  // F6 in the page: the keyboard is back here.
  const left = state?.left ?? 0;
  useEffect(() => {
    if (left > 0) slot.current?.focus();
  }, [left]);
  useEffect(() => {
    if (!said) return;
    const timer = setTimeout(() => setSaid(''), 6000);
    return () => clearTimeout(timer);
  }, [said]);

  const act = async (fn: () => Promise<void>) => {
    setWorking(true);
    try {
      await fn();
    } catch (e) {
      onError(errorText(e));
    } finally {
      setWorking(false);
    }
  };
  const box = () => pane.current?.closest('.chat')?.querySelector<HTMLElement>('[data-testid="composer"]');
  const write = (text: string) => {
    appendToDraft(chatDraftKey(chatId), text);
    requestAnimationFrame(() => box()?.focus());
  };

  const point = () => {
    if (pointing) {
      void api.running.stopPick({ chatId });
      return;
    }
    setPointing(true);
    void act(async () => {
      try {
        const picked = await unwrap(api.running.pick({ chatId }));
        if (picked) {
          write(pickWords(picked, state?.address ?? ''));
          setSaid('It is in your message. Say what should be different.');
        }
      } finally {
        setPointing(false);
      }
    });
  };
  const sendPicture = () =>
    void act(async () => {
      const file = await unwrap(api.running.picture({ chatId }));
      if (!(await addToComposer(chatId, file))) throw new Error('Your message holds as many files as it can already.');
      setSaid('The picture is in your message.');
      box()?.focus();
    });
  const openTyped = (text: string) => {
    setTypedWrong(null);
    void show({ url: text })
      .then(() => setTyped(''))
      .catch((e: unknown) => setTypedWrong(errorText(e)));
  };

  const others = (places ?? []).filter((p) => p.kind === 'address' || !p.needsProgram);
  const mustStart = (places ?? []).some((p) => p.kind === 'page' && p.needsProgram);
  const nameOf = (p: PreviewPlace) => (p.kind === 'address' ? p.url : p.file);

  const choose = (
    <>
      {others.length > 0 && (
        <div className="change-actions" role="group" aria-label="What to show">
          {others.slice(0, 8).map((p) => (
            <Button
              key={nameOf(p)}
              size="sm"
              disabled={working}
              onClick={() => void act(() => show(p.kind === 'address' ? { url: p.url } : { file: p.file }))}
            >
              {rec.text(nameOf(p))}
            </Button>
          ))}
        </div>
      )}
      <form
        className="running-address"
        onSubmit={(e) => {
          e.preventDefault();
          if (typed.trim()) openTyped(typed);
        }}
      >
        <Field label="Its address on this computer" htmlFor={addressId} error={typedWrong}>
          <TextInput
            id={addressId}
            value={typed}
            placeholder="localhost:5173"
            spellCheck={false}
            autoComplete="off"
            onChange={(e) => setTyped(e.target.value)}
            testId="preview-address"
          />
        </Field>
        <Button type="submit" size="sm" disabled={!typed.trim()} testId="preview-open">
          Show it
        </Button>
      </form>
    </>
  );
  const devices = onDevices && (
    <Button kind="quiet" size="sm" icon="phone" onClick={onDevices} testId="preview-devices">
      Use a real phone or an emulator
    </Button>
  );

  return (
    <aside className="changes running" ref={pane} aria-label="See it running" data-testid="preview-pane">
      <div className="change-head">
        <Segments
          label="Show it as on a"
          options={[
            { value: 'phone', label: 'Phone', testId: 'preview-phone' },
            { value: 'computer', label: 'Computer', testId: 'preview-computer' },
          ]}
          value={size}
          onChange={(v) => {
            lastSize = v;
            setSize(v);
          }}
        />
        <button
          type="button"
          className="change-close"
          aria-label="Close preview"
          onClick={onClose}
          data-testid="preview-close"
        >
          <Icon name="x" size={16} />
        </button>
      </div>

      {!shown && places === null && <LoadingState title="Looking for something to show" />}
      {!shown && places !== null && (
        <div className="running-empty" data-testid="preview-empty">
          <EmptyState
            title={mustStart ? 'This app has to be started first' : 'Nothing to show yet'}
            body={
              mustStart
                ? 'Once it runs on this computer, it shows here by itself.'
                : 'When the AI makes a page or starts an app, you can see and use it here.'
            }
            action={
              <Button onClick={() => write(ASK_TO_START)} testId="preview-ask-start">
                Ask the AI to start it
              </Button>
            }
          />
          {choose}
          {devices}
        </div>
      )}

      {shown && (
        <>
          {state.status === 'failed' ? (
            <div data-testid="preview-failed" data-why={state.why}>
              <FailedState
                title={state.why === 'stopped' ? 'The page stopped' : 'Nothing is running there'}
                body={
                  state.why === 'no-answer'
                    ? `No program answers at ${rec.text(state.address)}. It may have stopped, or nobody has started it. It shows here as soon as it runs.`
                    : state.why === 'stopped'
                      ? 'It ran into an error of its own. Your chat and your files are fine.'
                      : `${rec.text(state.address)} could not be opened.`
                }
                onRetry={() => void api.running.again({ chatId })}
                extra={
                  state.why !== 'stopped' && (
                    <Button size="sm" onClick={() => write(ASK_TO_START)} testId="preview-ask-start">
                      Ask the AI to start it
                    </Button>
                  )
                }
              />
              {choose}
            </div>
          ) : (
            <div className="running-room" ref={room}>
              <div className={`running-frame is-${size}`}>
                <div
                  ref={slot}
                  className="running-slot"
                  tabIndex={0}
                  role="button"
                  aria-label={`The running page${state.title ? `, ${rec.text(state.title)}` : ''}. Press Enter to use it with the keyboard, and F6 to come back.`}
                  onKeyDown={(e) => {
                    if (e.key !== 'Enter') return;
                    e.preventDefault();
                    void api.running.enter({ chatId });
                  }}
                  data-testid="preview-slot"
                  data-status={state.status}
                >
                  {picture ? (
                    <img src={picture} alt="" />
                  ) : (
                    state.status === 'loading' && <span>Opening the page...</span>
                  )}
                </div>
              </div>
            </div>
          )}
          <p className="running-said" role="status" data-testid="preview-said">
            {pointing
              ? 'Press a part of the page. With the keyboard: Tab, then Enter. Escape stops.'
              : said || state.note}
          </p>
          <div className="change-main">
            <Button
              fullWidth
              icon="pencil"
              aria-pressed={pointing}
              disabled={state.status !== 'ready' || rec.on || (working && !pointing)}
              title={rec.on ? 'Not while Recording mode is on' : undefined}
              onClick={point}
              testId="preview-point"
            >
              {pointing ? 'Stop pointing' : 'Point at a part to change'}
            </Button>
            <Button
              fullWidth
              icon="image"
              disabled={state.status !== 'ready' || working}
              onClick={sendPicture}
              testId="preview-picture"
            >
              Send a picture to the chat
            </Button>
          </div>
          <Fold summary="More" testId="preview-more">
            <div className="running-more">
              <p className="change-small">
                Showing <span className="mono">{rec.text(state.address)}</span>. It runs apart from Nightport: it
                can&apos;t see your chats, keys or files.
              </p>
              <div className="change-actions">
                <Button
                  size="sm"
                  icon="refresh"
                  onClick={() => void api.running.again({ chatId })}
                  testId="preview-again"
                >
                  Load it again
                </Button>
                {/^https?:/.test(state.address) && (
                  <Button
                    size="sm"
                    icon="external"
                    onClick={() =>
                      void act(async () => void (await unwrap(api.running.openOutside({ chatId, url: state.address }))))
                    }
                  >
                    Open in my browser
                  </Button>
                )}
                {devices}
              </div>
              {state.status !== 'failed' && choose}
            </div>
          </Fold>
        </>
      )}
    </aside>
  );
}

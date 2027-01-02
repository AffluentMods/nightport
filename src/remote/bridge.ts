// The page on a phone: there is no preload there, so this puts a window.switchboard in its place
// that sends each call to Nightport on the PC (electron/remote/server.ts) and listens for its
// events. It must be imported before anything that reads window.switchboard (see main.tsx).
//
// Every call is named after its place in the API (chats.send is chats:send), so calls added to the
// window later work on the phone with nothing to change here. The few that aren't are below.
import type { NightportApi, Result } from '../../electron/shared/types';
import { TOKEN_STORAGE_KEY, decodeWire, encodeWire } from '../../electron/remote/wire';

type Listener = (payload: unknown) => void;

/** True when the page runs in a phone's browser rather than in Nightport's window. Only a real page has a location. */
export const isRemote =
  typeof window !== 'undefined' &&
  typeof location !== 'undefined' &&
  !(window as { switchboard?: unknown }).switchboard;

/** The pairing link carries the phone's key after #pair=; it is kept, and taken out of the address. */
function takePairingKey(): void {
  const m = /^#pair=([A-Za-z0-9_-]{32,128})$/.exec(location.hash);
  if (!m) return;
  localStorage.setItem(TOKEN_STORAGE_KEY, m[1]!);
  history.replaceState(null, '', location.pathname + location.search);
}

export const remoteKey = (): string | null => localStorage.getItem(TOKEN_STORAGE_KEY);

/** Pairing removed on the PC: forget the key and show the pairing screen. */
function unpaired(): void {
  localStorage.removeItem(TOKEN_STORAGE_KEY);
  window.dispatchEvent(new Event('nightport-unpaired'));
}

const UNREACHABLE = "Can't reach Nightport on your computer. Check that Tailscale is on and Nightport is open.";

async function call(channel: string, input?: unknown): Promise<Result<unknown>> {
  const key = remoteKey();
  if (!key) return { ok: false, error: 'This phone is not paired yet.' };
  let res: Response;
  try {
    res = await fetch('/api/call', {
      method: 'POST',
      headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
      body: JSON.stringify({ channel, input: encodeWire(input) }),
    });
  } catch {
    return { ok: false, error: UNREACHABLE };
  }
  if (res.status === 401) unpaired();
  try {
    return decodeWire(await res.json()) as Result<unknown>;
  } catch {
    return { ok: false, error: UNREACHABLE };
  }
}

/** The PC's events, one JSON object per line, over a fetch that stays open; reconnects when dropped. */
const listeners = new Map<string, Set<Listener>>();
let streaming = false;
let connectedBefore = false;
/** Fired when the phone reconnects after missing events (see useResync). */
export const RESYNC_EVENT = 'nightport-resync';

async function stream(): Promise<void> {
  let wait = 1000;
  for (;;) {
    const key = remoteKey();
    if (!key) {
      streaming = false;
      return;
    }
    try {
      const res = await fetch('/api/events', { headers: { authorization: `Bearer ${key}` }, cache: 'no-store' });
      if (res.status === 401) {
        unpaired();
        streaming = false;
        return;
      }
      if (!res.ok || !res.body) throw new Error(String(res.status));
      const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
      let buf = '';
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        wait = 1000;
        buf += value;
        let nl: number;
        while ((nl = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, nl).trim();
          buf = buf.slice(nl + 1);
          if (!line) continue;
          const { channel, payload } = JSON.parse(line) as { channel: string; payload: unknown };
          if (channel === 'remote:hello') {
            // Back after a drop: events were missed, so open views load themselves again.
            if (connectedBefore) window.dispatchEvent(new Event(RESYNC_EVENT));
            connectedBefore = true;
          }
          for (const l of listeners.get(channel) ?? []) l(decodeWire(payload));
        }
      }
    } catch {
      // Dropped (phone asleep, Wi-Fi to mobile data): try again, more slowly each time.
    }
    window.dispatchEvent(new Event('nightport-disconnected'));
    await new Promise((r) => setTimeout(r, wait));
    wait = Math.min(wait * 2, 15_000);
  }
}

function subscribe(channel: string, listener: Listener): () => void {
  let set = listeners.get(channel);
  if (!set) listeners.set(channel, (set = new Set()));
  set.add(listener);
  if (!streaming) {
    streaming = true;
    void stream();
  }
  return () => set.delete(listener);
}

/** Calls whose names don't follow namespace:function, or that need the phone's own handling. */
const SPECIAL: Record<string, Record<string, unknown>> = {
  chats: { onEvent: (l: Listener) => subscribe('chat:event', l) },
  mcp: { labTools: () => call('lab:tools') },
  // A file picked on the phone has no path on the PC; its bytes are sent instead.
  files: { pathForFile: () => '' },
  attachments: {
    addFiles: async (chatId: number, files: File[]) => {
      const added: unknown[] = [];
      for (const f of files) {
        const r = await call('attachments:addData', {
          chatId,
          name: f.name,
          data: new Uint8Array(await f.arrayBuffer()),
        });
        if (!r.ok) return r;
        added.push(r.data);
      }
      return { ok: true, data: added };
    },
  },
};

/**
 * A subscription the PC doesn't send to a phone: nothing to hear, but a real way to stop. Made into a
 * call, it gave a promise, and the page broke when the part that listened went away.
 */
const notSentHere = () => () => undefined;

/** Top-level functions directly on window.switchboard (not namespace objects). */
const TOP_LEVEL: Record<string, unknown> = {
  edition: () => call('app:edition'),
};

function makeApi(): NightportApi {
  const spaces = new Map<string, object>();
  return new Proxy({} as NightportApi, {
    get(_t, ns) {
      if (typeof ns !== 'string') return undefined;
      if (Object.hasOwn(TOP_LEVEL, ns)) return TOP_LEVEL[ns];
      let space = spaces.get(ns);
      if (!space) {
        const fns = new Map<string, unknown>();
        space = new Proxy(
          {},
          {
            get(_s, fn) {
              if (typeof fn !== 'string') return undefined;
              if (!fns.has(fn)) {
                const plain = /^on[A-Z]/.test(fn) ? notSentHere : (input?: unknown) => call(`${ns}:${fn}`, input);
                fns.set(fn, SPECIAL[ns]?.[fn] ?? plain);
              }
              return fns.get(fn);
            },
          },
        );
        spaces.set(ns, space);
      }
      return space;
    },
  });
}

/** Over plain http (Tailscale, no certificate) the browser has no navigator.clipboard; copy the old way. */
function clipboardFallback(): void {
  if (navigator.clipboard) return;
  const writeText = (text: string) => {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand('copy');
    area.remove();
    return ok ? Promise.resolve() : Promise.reject(new Error("Couldn't copy."));
  };
  Object.defineProperty(navigator, 'clipboard', {
    value: { writeText, readText: () => Promise.reject(new Error('Paste with the keyboard on the phone.')) },
  });
}

if (isRemote) {
  takePairingKey();
  clipboardFallback();
  document.documentElement.classList.add('remote');
  (window as unknown as { switchboard: NightportApi }).switchboard = makeApi();
}

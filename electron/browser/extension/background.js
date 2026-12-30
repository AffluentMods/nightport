// Nightport's extension: asks Nightport (on this PC, 127.0.0.1 only) for the next step a chat wants,
// does it in the "Nightport" tab group, and posts the result back. Chats never touch tabs outside
// that group: only my own Ask in the popup reads the page I have open, once. It never reads cookies, passwords, history or downloads, and stops when paused.
'use strict';

const PAIRING = /^nightport-browser:(\d{4,5}):([A-Za-z0-9_-]{32,64})$/;
const PORTS = [47831, 47832, 47833, 47834, 47835, 47836, 47837, 47838, 47839, 47840];
const LOAD_MS = 15000;
const SETTLE_MS = 800;
// Kept in step with GUARDED_PATHS in electron/browser/protocol.ts (a test checks).
const GUARDED_PATHS_SOURCE =
  '\\/(settings|account|accounts|billing|payment|payments|checkout|wallet|security|password|login|signin|sign-in|oauth|authorize)(\\/|$|\\?)';

// ---- Signing: the pairing key signs each request and checks each step; it never travels ----

const enc = new TextEncoder();
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
async function hmac(key, text) {
  const k = await crypto.subtle.importKey('raw', enc.encode(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', k, enc.encode(text)));
}
function newNonce() {
  const b = crypto.getRandomValues(new Uint8Array(24));
  return btoa(String.fromCharCode(...b))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}
/** Headers for one signed request to Nightport, and the nonce its answer must be signed with. */
async function signed(token, path) {
  const ts = Date.now();
  const nonce = newNonce();
  const sig = await hmac(token, ['nightport-ext', String(ts), nonce, path].join('|'));
  return { nonce, headers: { 'x-nightport-auth': `${ts}.${nonce}.${sig}`, 'content-type': 'application/json' } };
}

/** Something I pressed in the popup, asked of Nightport. The signature covers the words too, and only
 *  an answer signed for this request counts: a program that took the port gets nothing believed. */
async function askNightport(name, body) {
  const p = await pairing();
  if (!p) throw new Error('This browser is paused or not paired.');
  const path = `/ext/popup/${name}`;
  const words = JSON.stringify(body);
  const hash = hex(await crypto.subtle.digest('SHA-256', enc.encode(words)));
  const { nonce, headers } = await signed(p.token, `${path}#${hash}`);
  let res;
  try {
    res = await fetch(`${await base(p)}${path}`, { method: 'POST', headers, body: words, cache: 'no-store' });
  } catch {
    throw new Error("Can't reach Nightport. Is it open?");
  }
  if (!res.ok) throw new Error(`Nightport turned that down (${res.status}).`);
  const said = await res.json().catch(() => ({}));
  const want = await hmac(p.token, ['nightport-answer', nonce, String(said.answer)].join('|'));
  if (said.sig !== want) throw new Error('Something other than Nightport answered. Nothing was done.');
  const answer = JSON.parse(said.answer);
  if (answer.error) throw new Error(answer.error);
  return answer.ok;
}

/** What chats did here, for the popup's Watch: the last few steps, gone when the browser closes. */
const DONE = {
  open: 'Opened',
  read: 'Read the page',
  find: 'Looked for something',
  screenshot: 'Took a picture',
  scroll: 'Scrolled',
  hover: 'Pointed at something',
  back: 'Went back',
  forward: 'Went forward',
  reload: 'Loaded it again',
  click: 'Clicked',
  tick: 'Ticked a box',
  select: 'Picked from a list',
  type: 'Typed',
  press_key: 'Pressed a key',
  drag: 'Dragged',
  upload: 'Sent a file',
  close_tab: 'Closed a tab',
};
const noted = (action, result) =>
  inLine('log', async () => {
    if (!DONE[action]) return;
    const { log = [] } = await chrome.storage.session.get('log');
    const site = result.url ? hostOf(result.url) : '';
    log.unshift({ at: Date.now(), what: DONE[action], site, ok: result.ok });
    await chrome.storage.session.set({ log: log.slice(0, 30) });
  }).catch(() => undefined);

/** "Pick a part": runs in the page until I click something on it (its words) or press Escape (null). */
function pickPart() {
  return new Promise((done) => {
    const box = document.createElement('div');
    const hint = document.createElement('div');
    for (const el of [box, hint]) {
      el.style.cssText = 'all:initial;position:fixed;z-index:2147483647;pointer-events:none;box-sizing:border-box;';
      document.documentElement.append(el);
    }
    box.style.cssText += 'border:2px solid #8b92ff;background:rgba(139,146,255,.18);border-radius:4px;';
    hint.style.cssText +=
      'left:50%;top:16px;transform:translateX(-50%);padding:10px 16px;border-radius:8px;background:#16171d;' +
      "color:#f1f1f1;font:14px 'Segoe UI',system-ui,sans-serif;box-shadow:0 4px 16px rgba(0,0,0,.4);";
    hint.textContent = 'Click the part to ask about. Escape to stop.';
    let at = null;
    const move = (e) => {
      const el = e.target instanceof Element ? e.target : null;
      if (!el || el === document.documentElement) return;
      at = el;
      const r = el.getBoundingClientRect();
      Object.assign(box.style, {
        left: `${r.left}px`,
        top: `${r.top}px`,
        width: `${r.width}px`,
        height: `${r.height}px`,
      });
    };
    const quiet = (e) => {
      e.preventDefault();
      e.stopImmediatePropagation();
    };
    const end = (words) => {
      for (const [type, f] of on) window.removeEventListener(type, f, true);
      box.remove();
      hint.remove();
      done(words);
    };
    const on = [
      ['mousemove', move],
      ['pointerdown', quiet],
      ['mousedown', quiet],
      ['pointerup', quiet],
      ['mouseup', quiet],
      [
        'click',
        (e) => {
          // The page's own script can't pick for me.
          if (!e.isTrusted) return;
          quiet(e);
          move(e);
          end(at ? (at.innerText || at.textContent || '').trim().slice(0, 60000) : null);
        },
      ],
      [
        'keydown',
        (e) => {
          if (e.key !== 'Escape' || !e.isTrusted) return;
          quiet(e);
          end(null);
        },
      ],
    ];
    for (const [type, f] of on) window.addEventListener(type, f, true);
  });
}

async function pick(tabId) {
  const url = (await chrome.tabs.get(tabId)).url;
  await chrome.tabs.update(tabId, { active: true });
  const [got] = await chrome.scripting.executeScript({ target: { tabId }, func: pickPart });
  const words = got && got.result;
  if (!words) return;
  await chrome.storage.session.set({ picked: { tabId, url, text: words } });
  // The popup closed when the page was clicked: back open where the browser can, else a mark says it waits.
  try {
    await chrome.action.openPopup();
  } catch {
    await chrome.action.setBadgeText({ text: '1' });
    await chrome.action.setBadgeBackgroundColor({ color: '#8b92ff' });
  }
}

let running = false;
// Asked to start while it was still ending (Pair pressed just then): it goes round once more.
let again = false;
// The request waiting on Nightport for the next step: Pause and Forget end it at once.
let asking = null;
let pairingGeneration = 0;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** What the toolbar shows: the logo when chats can use this browser, dimmed when they can't. */
async function setState(text, on) {
  await chrome.storage.local.set({ state: text, stateAt: Date.now() });
  const icon = (n) => `icon-${on ? '' : 'off-'}${n}.png`;
  await chrome.action.setIcon({ path: { 16: icon(16), 24: icon(24), 32: icon(32) } }).catch(() => undefined);
  await chrome.action.setTitle({ title: on ? 'Nightport' : `Nightport: ${text}` });
  // A mark only when it needs me: a code it refused, or something else on Nightport's port.
  const needsMe = !on && /refused|turned the connection down|^Something other/.test(text);
  await chrome.action.setBadgeText({ text: needsMe ? '!' : '' });
  await chrome.action.setBadgeBackgroundColor({ color: '#e0a040' });
}

// ---- A newer version on disk: this one reloads itself ----

/** The Nightport group from before a reload, which forgets it: only within a minute, and only ours. */
async function restoreGroup() {
  const { keepGroup } = await chrome.storage.local.get('keepGroup');
  if (!keepGroup) return;
  await chrome.storage.local.remove('keepGroup');
  if (Date.now() - keepGroup.at > 60000) return;
  const g = await chrome.tabGroups.get(keepGroup.id).catch(() => null);
  if (g && g.title === 'Nightport') await chrome.storage.session.set({ groupId: g.id });
}
const restored = restoreGroup().catch(() => undefined);

/** Nightport wrote a newer version of this extension to its folder: load it, once per version. */
async function reloadFor(version) {
  if (!version || version === chrome.runtime.getManifest().version) return false;
  const { reloadedFor } = await chrome.storage.local.get('reloadedFor');
  if (reloadedFor === version) return false;
  const { groupId } = await chrome.storage.session.get('groupId');
  await chrome.storage.local.set({
    reloadedFor: version,
    ...(typeof groupId === 'number' ? { keepGroup: { id: groupId, at: Date.now() } } : {}),
  });
  chrome.runtime.reload();
  return true;
}

async function pairing() {
  const { pairing, paused } = await chrome.storage.local.get(['pairing', 'paused']);
  if (paused || !pairing) return null;
  return pairing;
}

// ---- The Nightport tab group: the only tabs this extension uses ----

async function groupId() {
  await restored;
  const { groupId } = await chrome.storage.session.get('groupId');
  if (typeof groupId !== 'number') return null;
  try {
    await chrome.tabGroups.get(groupId);
    return groupId;
  } catch {
    return null;
  }
}

async function ourTab(id) {
  if (typeof id !== 'number') throw new Error('Open a page first (no tab given, and none used yet).');
  let tab;
  try {
    tab = await chrome.tabs.get(id);
  } catch {
    throw new Error(`Tab ${id} is closed.`);
  }
  const g = await groupId();
  if (g === null || tab.groupId !== g)
    throw new Error(`Tab ${id} isn't in the Nightport tab group, so it can't be used.`);
  return tab;
}

/** One at a time: two chats opening a page at once share the one group. */
const newTab = (url) => inLine('group', () => makeTab(url));
// A group alone shares the active tab with the user's other tabs. Keep our group
// in an unfocused window, including groups restored from older versions.
async function groupWindow(g) {
  if (g !== null) {
    const { windowId } = await chrome.tabGroups.get(g);
    const tabs = await chrome.tabs.query({ windowId });
    if (tabs.length && tabs.every((t) => t.groupId === g)) return { windowId, group: g };
  }
  const win = await chrome.windows.create({ focused: false, url: 'about:blank', type: 'normal' });
  const windowId = win.id;
  const blank = win.tabs?.[0];
  if (!blank || typeof windowId !== 'number') throw new Error('Could not open the Nightport window.');
  const creating = g === null;
  if (creating) {
    g = await chrome.tabs.group({ createProperties: { windowId }, tabIds: [blank.id] });
    await chrome.tabGroups.update(g, { title: 'Nightport', color: 'purple' });
  } else {
    const moved = await chrome.tabGroups.move(g, { windowId, index: -1 });
    g = moved.id;
  }
  await chrome.storage.session.set({ groupId: g });
  if (!creating) {
    const current = await chrome.tabs.get(blank.id).catch(() => null);
    if (
      current?.windowId === windowId &&
      current.groupId === -1 &&
      current.url === 'about:blank' &&
      !current.pendingUrl
    )
      await chrome.tabs.remove(blank.id);
  }
  return { windowId, group: g, first: blank.id };
}

async function makeTab(url) {
  const g = await groupId();
  const { windowId, group, first } = await groupWindow(g);
  if (g === null) {
    await ourTab(first);
    return chrome.tabs.update(first, { url });
  }
  const tab = await chrome.tabs.create({ windowId, active: false, url: 'about:blank' });
  await chrome.tabs.group({ groupId: group, tabIds: [tab.id] });
  await ourTab(tab.id);
  return chrome.tabs.update(tab.id, { url });
}

function isolatedTab(id) {
  return inLine('group', async () => {
    const tab = await ourTab(id);
    const { windowId } = await groupWindow(tab.groupId);
    const now = await ourTab(id);
    if (now.windowId !== windowId) throw new Error('Nightport window changed. Try again.');
    return now;
  });
}

/** Waits for the tab's page. One that is there while something embedded in it goes on loading (an ad that
 *  never ends) counts as loaded after a moment; one on its way to another address doesn't. */
async function loaded(id) {
  const end = Date.now() + LOAD_MS;
  let usable = 0;
  await sleep(250);
  while (Date.now() < end) {
    const t = await chrome.tabs.get(id);
    if (t.status === 'complete') return t;
    const how = { target: { tabId: id, frameIds: [0] }, injectImmediately: true, func: () => document.readyState };
    const [r] = t.pendingUrl ? [] : await soon(chrome.scripting.executeScript(how), []);
    if (!r || r.result === 'loading') usable = 0;
    else if (!usable) usable = Date.now();
    else if (Date.now() - usable > SETTLE_MS) return t;
    await sleep(200);
  }
  return chrome.tabs.get(id);
}

const hostOf = (url) => {
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return '';
  }
};

/** An act goes only to the page Nightport approved it for. */
function samePage(tab, expectUrl) {
  if (!expectUrl) return;
  let same = false;
  try {
    same = new URL(tab.url).origin === new URL(expectUrl).origin;
  } catch {
    same = false;
  }
  if (!same)
    throw new Error(`The tab moved to ${hostOf(tab.url) || 'another page'} since it was read. Read it again first.`);
}

// ---- Reaching into the page (page.js does the work there; each embedded frame has its own) ----

const VERSION = chrome.runtime.getManifest().version;
/** Numbers in a frame start at its place in the list times this, so a number says which frame it's in. */
const PER_FRAME = 1000;
const MOST_FRAMES = 8;

/** Runs one of page.js's functions in a frame, putting page.js there first if it isn't yet. */
async function inFrame(tabId, frameId, name, ...args) {
  // An embedded page is read as far as it has come: one that never finishes loading would never answer.
  const how = { target: { tabId, frameIds: [frameId] }, injectImmediately: frameId !== 0 };
  const go = async () => {
    const [r] = await chrome.scripting.executeScript({
      ...how,
      args: [VERSION, name, args],
      func: (version, fn, given) => {
        const here = globalThis.__nightport;
        return here && here.v === version ? here[fn](...given) : { missing: true };
      },
    });
    return r ? r.result : null;
  };
  let r = await go();
  if (r && r.missing) {
    await chrome.scripting.executeScript({ ...how, files: ['page.js'] });
    r = await go();
  }
  if (r && r.missing) throw new Error('The page could not be read. Reload it and try again.');
  if (r && r.error) throw new Error(r.error);
  return r;
}

/** How long an embedded frame may take to answer: an ad still loading there doesn't hold the page up. */
const FRAME_MS = 2000;
const soon = (work, late) => Promise.race([work.catch(() => late), sleep(FRAME_MS).then(() => late)]);

/** The page's frames that show something, the page itself first. */
async function framesOf(tabId) {
  const size = () => ({ w: innerWidth, h: innerHeight });
  const target = { tabId, allFrames: true };
  const all = await soon(chrome.scripting.executeScript({ target, injectImmediately: true, func: size }), []);
  const shown = all.filter((f) => f.frameId !== 0 && f.result && f.result.w >= 60 && f.result.h >= 24);
  return [0, ...shown.map((f) => f.frameId)].slice(0, MOST_FRAMES);
}
/** The same, kept, so a number finds its frame again. `add`: the ones known keep their place. */
async function numberedFrames(tabId, add) {
  const now = await framesOf(tabId);
  const known = add ? await frameList(tabId) : [0];
  const list = [...known, ...now.filter((f) => !known.includes(f))].slice(0, MOST_FRAMES);
  await chrome.storage.session.set({ [`frames:${tabId}`]: list });
  return list;
}
const frameList = async (tabId) => {
  const k = `frames:${tabId}`;
  return (await chrome.storage.session.get(k))[k] || [0];
};
async function frameFor(tabId, ref) {
  if (typeof ref !== 'number') return 0;
  const id = (await frameList(tabId))[Math.floor(ref / PER_FRAME)];
  if (id === undefined) throw new Error(`[${ref}] isn't on the page any more. Read it again.`);
  return id;
}

// ---- Boxes a page puts up (alert, confirm, prompt) and windows it opens ----
// They run in the page's own world, just while a step does its work: a box would otherwise hold the
// page, and the step with it, until I answered it. The answer is No unless the step says Yes.

function shimOn(accept, reply) {
  if (window.__nightportBoxes) window.__nightportBoxes.off();
  const said = [];
  const opened = [];
  const was = {
    alert: window.alert,
    confirm: window.confirm,
    prompt: window.prompt,
    open: window.open,
    click: HTMLInputElement.prototype.click,
    showPicker: HTMLInputElement.prototype.showPicker,
  };
  const now = {
    alert: (m) => void said.push(['alert', String(m ?? '')]),
    confirm: (m) => (said.push(['confirm', String(m ?? '')]), accept),
    prompt: (m, d) => (said.push(['prompt', String(m ?? '')]), accept ? String(reply ?? d ?? '') : null),
    open: (u, target, ...rest) => {
      if (['_self', '_top', '_parent'].includes(target)) return was.open.call(window, u, target, ...rest);
      try {
        opened.push(new URL(String(u || ''), document.baseURI).href);
      } catch {
        // Not an address: nothing to open.
      }
      return null;
    },
  };
  // A site that makes its file field on the spot: it goes to page.js instead of a file picker.
  const hand = (own) =>
    function (...a) {
      if (this.type !== 'file') return own.apply(this, a);
      const loose = !this.isConnected;
      if (loose) {
        this.style.display = 'none';
        document.documentElement.append(this);
      }
      this.dispatchEvent(new Event('nightport-file-field', { bubbles: true, composed: true }));
    };
  now.click = hand(was.click);
  now.showPicker = hand(was.showPicker);
  for (const k of ['alert', 'confirm', 'prompt', 'open']) window[k] = now[k];
  HTMLInputElement.prototype.click = now.click;
  HTMLInputElement.prototype.showPicker = now.showPicker;
  window.__nightportBoxes = {
    said,
    opened,
    off() {
      for (const k of ['alert', 'confirm', 'prompt', 'open']) if (window[k] === now[k]) window[k] = was[k];
      if (HTMLInputElement.prototype.click === now.click) HTMLInputElement.prototype.click = was.click;
      if (HTMLInputElement.prototype.showPicker === now.showPicker)
        HTMLInputElement.prototype.showPicker = was.showPicker;
      delete window.__nightportBoxes;
    },
  };
}
function shimOff() {
  const b = window.__nightportBoxes;
  if (!b) return null;
  b.off();
  return { said: b.said.slice(0, 5).map(([k, t]) => [k, t.slice(0, 300)]), opened: b.opened.slice(0, 5) };
}
const inPageWorld = async (tabId, frameId, func, args = []) => {
  const [r] = await chrome.scripting.executeScript({
    target: { tabId, frameIds: [frameId] },
    world: 'MAIN',
    func,
    args,
  });
  return r ? r.result : null;
};

// ---- Pictures ----

/** Longest side of a picture, in pixels: enough to read, and what models take without shrinking it again. */
const PICTURE_MAX = 1600;

/** The window's picture, cut to a box when asked, no larger than that; its size and scale kept for find. */
async function picture(tabId, dataUrl, box, windowWidth) {
  const shot = await createImageBitmap(await (await fetch(dataUrl)).blob());
  const dense = shot.width / windowWidth;
  const pad = 12;
  const x = box ? Math.max(0, Math.round((box.x - pad) * dense)) : 0;
  const y = box ? Math.max(0, Math.round((box.y - pad) * dense)) : 0;
  const w = Math.max(1, Math.min(shot.width - x, box ? Math.round((box.w + 2 * pad) * dense) : shot.width));
  const h = Math.max(1, Math.min(shot.height - y, box ? Math.round((box.h + 2 * pad) * dense) : shot.height));
  const scale = Math.min(1, PICTURE_MAX / Math.max(w, h));
  const canvas = new OffscreenCanvas(Math.max(1, Math.round(w * scale)), Math.max(1, Math.round(h * scale)));
  const ink = canvas.getContext('2d');
  ink.imageSmoothingQuality = 'high';
  ink.drawImage(shot, x, y, w, h, 0, 0, canvas.width, canvas.height);
  const bytes = new Uint8Array(await (await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.75 })).arrayBuffer());
  let raw = '';
  for (let i = 0; i < bytes.length; i += 32768) raw += String.fromCharCode(...bytes.subarray(i, i + 32768));
  await chrome.storage.session.set({
    [`shot:${tabId}`]: { per: 1 / (scale * dense), x: x / dense, y: y / dense, w: canvas.width, h: canvas.height },
  });
  return { image: `data:image/jpeg;base64,${btoa(raw)}`, w: canvas.width, h: canvas.height };
}

// ---- The steps ----

const describe = (tab) => `tab ${tab.id}: ${tab.title || '(no title)'} | ${tab.url}`;

/** One at a time where two would trip over each other: steps in the same tab, and pictures. */
const lines = new Map();
function inLine(key, work) {
  const next = (lines.get(key) || Promise.resolve()).then(work, work);
  const quiet = next.catch(() => undefined);
  lines.set(key, quiet);
  void quiet.then(() => lines.get(key) === quiet && lines.delete(key));
  return next;
}

/** One of page.js's functions in every embedded frame at once; how many were still loading too. */
async function inOthers(tabId, frames, name, arg) {
  const late = {};
  const got = await Promise.all(
    frames.slice(1).map((f, i) => {
      const work = inFrame(tabId, f, name, arg, (i + 1) * PER_FRAME).catch(() => null);
      return soon(work, late);
    }),
  );
  const others = got
    .filter((f) => f && f !== late && (f.text || f.elements))
    .map((f) => ({ url: f.url, text: f.text || '', elements: f.elements, refs: f.refs }));
  return { others, late: got.filter((f) => f === late).length };
}

async function look(tab, a, base) {
  const frames = await numberedFrames(tab.id, false);
  const offset = a.offset ?? 0;
  if (!Number.isSafeInteger(offset) || offset < 0 || offset > 1000000 || (offset && !a.full))
    throw new Error('Use full with a valid continuation offset.');
  const p = await inFrame(tab.id, 0, 'read', Boolean(a.full), 0, offset);
  const tail = !p.cut
    ? ''
    : !a.full
      ? '\n(Visible text clipped. Read again with full=true.)'
      : p.next
        ? '\n[Nightport continuation: read this unchanged tab with full=true and offset=' + p.next + ']'
        : '\n[Page limit reached. Text is incomplete. Use Copy contents or export.]';
  const { others, late } = await inOthers(tab.id, frames, 'read', Boolean(a.full));
  const text =
    `Title: ${p.title}\nAddress: ${p.url}\nScrolled: ${p.where}% of the page\n\n` +
    `Text${a.full ? '' : ' on screen'}:\n${p.text || '(none)'}${tail}\n\n` +
    `Links, buttons and fields:\n${p.elements || '(none)'}${p.more ? '\n(There are more: scroll, or use find.)' : ''}` +
    (late ? '\n\n(Something embedded in the page is still loading: read again if you miss it.)' : '');
  return { ...base, url: p.url, title: p.title, doc: p.doc, refs: p.refs, frames: others, text };
}

async function findIn(tab, a, base) {
  if (typeof a.x === 'number') {
    const s = (await chrome.storage.session.get(`shot:${tab.id}`))[`shot:${tab.id}`];
    if (!s) throw new Error('Take a screenshot of this tab first: x and y are a place in it.');
    if (a.x > s.w || a.y > s.h) throw new Error(`That's outside the last screenshot, which is ${s.w} by ${s.h}.`);
    const p = await inFrame(tab.id, 0, 'findAt', s.x + a.x * s.per, s.y + a.y * s.per, a.x, a.y);
    return { ...base, url: p.url, title: p.title, doc: p.doc, refs: p.refs, text: `There:\n${p.elements}` };
  }
  const frames = await numberedFrames(tab.id, true);
  const p = await inFrame(tab.id, 0, 'find', a.text, 0);
  const { others } = await inOthers(tab.id, frames, 'find', a.text);
  const none = `Nothing on the page says "${a.text}".${others.length ? '' : ' It may be further on, or worded another way: read with full, or take a screenshot.'}`;
  return {
    ...base,
    url: p.url,
    title: p.title,
    doc: p.doc,
    refs: p.refs,
    frames: others,
    text: p.elements ? `Found:\n${p.elements}` : none,
  };
}

/** Chrome only pictures the tab in front, so ours comes forward for the moment it takes, then the tab
 *  the user was on goes back in front: their view is never left on ours. */
async function screenshot(target, a, base) {
  const tab = await isolatedTab(target.id);
  const front = async () => (await chrome.tabs.query({ active: true, windowId: tab.windowId }))[0];
  const was = await front();
  if (was?.groupId !== tab.groupId) throw new Error('The Nightport window changed. Try again.');
  const borrowed = was && was.id !== tab.id ? was.id : null;
  if (borrowed !== null) {
    await chrome.tabs.update(tab.id, { active: true });
    await sleep(250);
  }
  try {
    const frame = await frameFor(tab.id, a.ref);
    // A box in an embedded frame counts from the frame's corner, so that one gets the whole window.
    const box = typeof a.ref === 'number' ? await inFrame(tab.id, frame, 'boxFor', a.ref) : null;
    const { width } = await inFrame(tab.id, 0, 'state');
    // Only ever a picture of its own tab: if another tab came to the front meanwhile, none.
    if ((await front())?.id !== tab.id) throw new Error('Another tab came to the front; try again.');
    let raw;
    try {
      raw = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'jpeg', quality: 90 });
    } catch {
      throw new Error("The browser gave no picture: its window is minimized, or the page doesn't allow it. Use read.");
    }
    if ((await front())?.id !== tab.id) throw new Error('Another tab came to the front; try again.');
    const shot = await picture(tab.id, raw, frame === 0 ? box : null, width);
    // Where the tab is now: a page can move itself while its picture is taken.
    const now = await chrome.tabs.get(tab.id);
    return {
      ...base,
      url: now.pendingUrl || now.url,
      title: now.title,
      image: shot.image,
      text: `The picture is ${shot.w} by ${shot.h}. find with x and y in it numbers what's at that spot.`,
    };
  } finally {
    // Back to their tab, unless they picked another one meanwhile.
    if (
      borrowed !== null &&
      (await front())?.id === tab.id &&
      (await ourTab(borrowed).catch(() => null))?.windowId === tab.windowId
    )
      await chrome.tabs.update(borrowed, { active: true }).catch(() => undefined);
  }
}

async function waitFor(tab, a, base) {
  const end = Date.now() + Math.min(30, a.seconds || 10) * 1000;
  let yes = false;
  if (a.text) {
    for (;;) {
      const frames = await framesOf(tab.id);
      const got = await Promise.all(frames.map((f) => soon(inFrame(tab.id, f, 'says', a.text), null)));
      yes = got.some((r) => r && r.yes);
      if (yes === !a.gone || Date.now() >= end) break;
      await sleep(400);
    }
  } else await sleep(Math.max(0, end - Date.now()));
  const t = await chrome.tabs.get(tab.id);
  const text = !a.text
    ? 'Waited.'
    : yes === !a.gone
      ? `"${a.text}" is ${a.gone ? 'gone' : 'there'}.`
      : `"${a.text}" ${a.gone ? 'is still there' : "didn't show up"} after ${Math.min(30, a.seconds || 10)} seconds.`;
  return { ...base, url: t.url, title: t.title, text: `${text} Read the page to see it.` };
}

/** A step that acts as me: only on the page and the element Nightport approved it for. */
async function act(action, tab, a, base) {
  samePage(tab, a.expectPage || a.expectUrl);
  const frame = await frameFor(tab.id, a.ref);
  if (typeof a.to === 'number' && (await frameFor(tab.id, a.to)) !== frame)
    throw new Error('Both ends of a drag have to be in the same part of the page.');
  const expect = { url: a.expectUrl || '', label: a.expectLabel, toLabel: a.expectTo, guarded: GUARDED_PATHS_SOURCE };
  const before = await inFrame(tab.id, frame, 'state');
  await inPageWorld(tab.id, frame, shimOn, [a.dialog === 'accept', a.answer ?? null]).catch(() => undefined);
  let r;
  let boxes = null;
  try {
    if (action === 'click')
      r = await inFrame(tab.id, frame, 'click', a.ref, expect, { button: a.button, double: a.double });
    else if (action === 'tick') r = await inFrame(tab.id, frame, 'tick', a.ref, a.on !== false, expect);
    else if (action === 'select') r = await inFrame(tab.id, frame, 'select', a.ref, a.option, expect);
    else if (action === 'type')
      r = await inFrame(tab.id, frame, 'type', a.ref, a.text, { submit: a.submit, append: a.append }, expect);
    else if (action === 'press_key')
      r = await inFrame(tab.id, frame, 'key', a.key, { modifiers: a.modifiers || [], ref: a.ref ?? null }, expect);
    else if (action === 'drag')
      r = await inFrame(tab.id, frame, 'drag', a.ref, a.to ?? null, { x: a.dx || 0, y: a.dy || 0 }, expect);
    else {
      let first = true;
      for (const [i, f] of a.data.entries())
        for (let n = 0; n < Math.max(1, f.data.length); n += 4 * 1024 * 1024) {
          await inFrame(tab.id, frame, 'filePart', i, f.name, f.type, f.data.slice(n, n + 4 * 1024 * 1024), first);
          first = false;
        }
      r = await inFrame(tab.id, frame, 'upload', a.ref, expect);
    }
    await sleep(600);
  } finally {
    // Gone with its page when the step went to another one.
    boxes = await inPageWorld(tab.id, frame, shimOff).catch(() => null);
  }
  const t = await loaded(tab.id);
  const after = await inFrame(tab.id, frame, 'state').catch(() => null);
  const main = frame === 0 ? after : await inFrame(tab.id, 0, 'state').catch(() => null);
  const more = [];
  for (const [kind, said] of (boxes && boxes.said) || []) {
    const yes = a.dialog === 'accept';
    const answered =
      kind === 'alert'
        ? ''
        : yes
          ? ` and got ${kind === 'prompt' && typeof a.answer === 'string' ? `"${a.answer}"` : 'Yes'}`
          : ' and got No (to answer Yes, do the step again with dialog "accept")';
    more.push(`The page ${kind === 'alert' ? 'said' : 'asked'} "${said}"${answered}.`);
  }
  for (const url of [...new Set([...(r && r.opens ? [r.opens] : []), ...((boxes && boxes.opened) || [])])].slice(
    0,
    3,
  )) {
    if (!/^https?:/.test(url)) continue;
    const opened = await newTab(url);
    more.push(`It opened a new tab, in Nightport's group: tab ${opened.id} (${hostOf(url)}).`);
  }
  const fresh = after ? after.notices.filter((n) => !before.notices.includes(n)) : [];
  if (fresh.length) more.push(`The page now says: ${fresh.map((n) => `"${n}"`).join(' ')}`);
  return {
    ...base,
    url: t.url,
    title: t.title,
    ...(main ? { doc: main.doc } : {}),
    text: [(r && r.detail) || 'Done.', ...more, `The tab is now ${describe(t)}. Read it to see what changed.`].join(
      ' ',
    ),
  };
}

async function go(action, tab, base) {
  if (action === 'reload') await chrome.tabs.reload(tab.id);
  else
    try {
      if (action === 'forward') await chrome.tabs.goForward(tab.id);
      else await chrome.tabs.goBack(tab.id);
    } catch {
      // Some builds refuse this with history there; the page's own history works.
      await inPageWorld(tab.id, 0, action === 'forward' ? () => history.forward() : () => history.back());
    }
  await sleep(600);
  const t = await loaded(tab.id);
  const did = { back: 'Back to', forward: 'Forward to', reload: 'Reloaded' }[action];
  return { ...base, url: t.url, title: t.title, text: `${did} ${describe(t)}.` };
}

async function step(action, a) {
  if (action === 'tabs') {
    const g = await groupId();
    const tabs = g === null ? [] : await chrome.tabs.query({ groupId: g });
    return { text: tabs.length ? tabs.map(describe).join('\n') : 'No Nightport tabs open.' };
  }
  if (action === 'open') {
    let tab;
    if (typeof a.tab === 'number' && (await groupId()) !== null) {
      try {
        tab = await ourTab(a.tab);
      } catch {
        tab = await newTab(a.url);
      }
      if (tab.id === a.tab) {
        await isolatedTab(a.tab);
        tab = await chrome.tabs.update(tab.id, { url: a.url });
      }
    } else tab = await newTab(a.url);
    tab = await loaded(tab.id);
    return { tab: tab.id, url: tab.url, title: tab.title, text: `Opened ${describe(tab)}. Use read to see it.` };
  }
  const tab = await isolatedTab(a.tab);
  const base = { tab: tab.id };
  if (action === 'read') return look(tab, a, base);
  if (action === 'find') return findIn(tab, a, base);
  if (action === 'wait') return waitFor(tab, a, base);
  if (action === 'screenshot') return inLine('picture', () => screenshot(tab, a, base));
  if (action === 'pick_element') {
    if (!/^https?:\/\//i.test(tab.url || '')) {
      throw new Error('Element picking only works on http and https pages.');
    }
    if (new RegExp(GUARDED_PATHS_SOURCE, 'i').test(tab.url || '')) {
      throw new Error('Element picking is disabled on sign-in, mail, banking, and account pages.');
    }
    await chrome.tabs.update(tab.id, { active: true });
    const r = await inFrame(tab.id, 0, 'pickElement');
    if (new RegExp(GUARDED_PATHS_SOURCE, 'i').test(r.url || tab.url || '')) {
      throw new Error('Element picking is disabled on sign-in, mail, banking, and account pages.');
    }
    const styleLines = Object.entries(r.styles || {})
      .map(([k, v]) => `${k}: ${v}`)
      .join('; ');
    const details = [r.role ? `role=${r.role}` : '', r.ariaLabel ? `aria-label="${r.ariaLabel}"` : '']
      .filter(Boolean)
      .join(', ');
    const summary = [
      `Picked browser element on ${r.title || r.url} (${r.url})`,
      `Selector: \`${r.selector}\` (${r.rect.w}x${r.rect.h} at ${r.rect.x},${r.rect.y})${details ? ` [${details}]` : ''}`,
      r.text ? `Text: "${r.text}"` : '',
      styleLines ? `Styles: ${styleLines}` : '',
    ]
      .filter(Boolean)
      .join('\n');
    return { ...base, url: r.url || tab.url, title: r.title || tab.title, text: summary };
  }
  if (['back', 'forward', 'reload'].includes(action)) return go(action, tab, base);
  if (action === 'scroll') {
    const r = await inFrame(
      tab.id,
      await frameFor(tab.id, a.ref),
      'scroll',
      a.direction,
      a.screens || 1,
      a.ref ?? null,
    );
    await sleep(400);
    const text = `Scrolled ${a.direction}; now ${r.where}% of the way down. Read to see it.`;
    return { ...base, url: tab.url, title: tab.title, text };
  }
  if (action === 'hover') {
    const r = await inFrame(tab.id, await frameFor(tab.id, a.ref), 'hover', a.ref);
    await sleep(400);
    return { ...base, url: tab.url, title: tab.title, text: `${r.detail} Read to see what it opened.` };
  }
  if (action === 'close_tab') {
    await chrome.tabs.remove(tab.id);
    await chrome.storage.session.remove([`frames:${tab.id}`, `shot:${tab.id}`]);
    return { ...base, text: `Closed tab ${tab.id}.` };
  }
  if (['click', 'tick', 'select', 'type', 'press_key', 'drag', 'upload'].includes(action))
    return act(action, tab, a, base);
  throw new Error(`Unknown step: ${action}`);
}

// ---- The link to Nightport ----

async function base(p) {
  return `http://127.0.0.1:${p.port}`;
}

/** Does one step and posts what came of it. */
async function work(p, url, cmd) {
  const args = cmd.args || {};
  let result;
  try {
    result = await inLine(typeof args.tab === 'number' ? `tab ${args.tab}` : cmd.id, async () => {
      // Paused between the asking and the answer: the step isn't done.
      if (!(await pairing())) throw new Error('The browser is paused in the Nightport extension.');
      return { id: cmd.id, ok: true, ...(await step(cmd.action, args)) };
    });
  } catch (e) {
    result = { id: cmd.id, ok: false, error: String((e && e.message) || e) };
  }
  void noted(cmd.action, result);
  const r = await signed(p.token, '/ext/result');
  await fetch(`${url}/ext/result`, { method: 'POST', headers: r.headers, body: JSON.stringify(result) }).catch(
    () => undefined,
  );
}

async function loop() {
  if (running) {
    again = true;
    return;
  }
  running = true;
  again = false;
  // Keeps the worker awake while it waits on Nightport (an extension call resets its idle clock).
  const awake = setInterval(() => chrome.runtime.getPlatformInfo(), 20000);
  try {
    let saidHello = false;
    let generation = pairingGeneration;
    for (;;) {
      if (generation !== pairingGeneration) {
        saidHello = false;
        generation = pairingGeneration;
      }
      const p = await pairing();
      if (!p) {
        await setState((await chrome.storage.local.get('paused')).paused ? 'Paused' : 'Not paired', false);
        break;
      }
      const url = await base(p);
      let res;
      let nonce;
      try {
        if (!saidHello) {
          const h = await signed(p.token, '/ext/hello');
          const hello = await fetch(`${url}/ext/hello`, {
            method: 'POST',
            headers: h.headers,
            body: JSON.stringify({
              agent: (navigator.userAgent.match(/Edg\/[\d.]+/) ||
                navigator.userAgent.match(/Chrome\/[\d.]+/) || ['Chromium'])[0],
              version: chrome.runtime.getManifest().version,
            }),
          });
          if (generation !== pairingGeneration) continue;
          if (hello.status === 401) {
            await setState(
              'Nightport refused the pairing code. Pair again with the code from Settings, Browser.',
              false,
            );
            break;
          }
          if (!hello.ok) {
            await setState(`Nightport turned the connection down (${hello.status}).`, false);
            await sleep(5000);
            continue;
          }
          await setState('Connected', true);
          saidHello = true;
          const said = await hello.json().catch(() => ({}));
          const sig = await hmac(p.token, ['nightport-hello', h.nonce, String(said.version)].join('|'));
          if (said.sig === sig && (await reloadFor(said.version))) break;
        }
        const n = await signed(p.token, '/ext/next');
        nonce = n.nonce;
        if (generation !== pairingGeneration) continue;
        asking = new AbortController();
        res = await fetch(`${url}/ext/next`, {
          method: 'POST',
          headers: n.headers,
          cache: 'no-store',
          signal: asking.signal,
        });
      } catch {
        if (asking?.signal.aborted) {
          asking = null;
          continue;
        }
        saidHello = false;
        await setState("Can't reach Nightport. Is it open, with the browser turned on?", false);
        await sleep(5000);
        continue;
      }
      if (generation !== pairingGeneration) continue;
      if (res.status === 401) {
        await setState('Nightport refused the pairing code. Pair again with the code from Settings, Browser.', false);
        break;
      }
      if (res.status === 204) {
        await setState('Connected', true);
        continue;
      }
      if (!res.ok) {
        await sleep(3000);
        continue;
      }
      // Only a step signed with the pairing key for this request: anything else isn't Nightport.
      let cmd;
      try {
        const body = await res.json();
        const want = await hmac(p.token, ['nightport-step', nonce, String(body.cmd)].join('|'));
        if (typeof body.cmd !== 'string' || body.sig !== want) throw new Error('unsigned');
        cmd = JSON.parse(body.cmd);
      } catch {
        await setState('Something other than Nightport answered on its port. Steps from it are ignored.', false);
        saidHello = false;
        await sleep(5000);
        continue;
      }
      // Not waited for: another chat's step in another tab goes on beside it (one tab's go in turn).
      if (generation === pairingGeneration) void work(p, url, cmd);
    }
  } finally {
    clearInterval(awake);
    running = false;
    if (again) void loop();
  }
}

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  // Only the extension's own pages: what it puts in a web page can't pair, pause or ask.
  if (sender.id !== chrome.runtime.id || !String(sender.url).startsWith(chrome.runtime.getURL(''))) return;
  if (msg && msg.type === 'ask-nightport') {
    askNightport(msg.name, msg.body).then(
      (ok) => reply({ ok }),
      (e) => reply({ error: String((e && e.message) || e) }),
    );
    return true;
  }
  if (msg && msg.type === 'pick') {
    void pick(msg.tab).catch(() => undefined);
    reply({ ok: true });
    return;
  }
  if (msg && msg.type === 'pair') {
    const m = PAIRING.exec(String(msg.code || '').trim());
    if (!m || !PORTS.includes(Number(m[1]))) {
      reply({ ok: false, error: "That isn't a Nightport pairing code. Copy it from Nightport's Settings, Browser." });
      return;
    }
    chrome.storage.local.set({ pairing: { port: Number(m[1]), token: m[2] }, paused: false }).then(() => {
      pairingGeneration++;
      asking?.abort();
      void loop();
      reply({ ok: true });
    });
    return true;
  }
  if (msg && msg.type === 'pause') {
    chrome.storage.local.set({ paused: Boolean(msg.paused) }).then(async () => {
      if (msg.paused) {
        asking?.abort();
        await setState('Paused', false);
      } else void loop();
      reply({ ok: true });
    });
    return true;
  }
  if (msg && msg.type === 'forget') {
    chrome.storage.local.remove(['pairing']).then(async () => {
      pairingGeneration++;
      asking?.abort();
      await setState('Not paired', false);
      reply({ ok: true });
    });
    return true;
  }
});

chrome.runtime.onStartup.addListener(() => void loop());
chrome.runtime.onInstalled.addListener(() => {
  chrome.alarms.create('nightport', { periodInMinutes: 0.5 });
  void loop();
});
chrome.alarms.onAlarm.addListener(() => void loop());
void loop();

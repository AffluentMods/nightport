'use strict';

const $ = (id) => document.getElementById(id);

// This page is read from disk each time it opens, so after an update it can be newer than the
// extension the browser still runs: then it offers to reload it. In step with manifest.json (a test
// checks).
const VERSION = '1.7.5';

// After Pair: when it started, so only a state written after it counts as its answer.
let pairingSince = 0;
let pairTimer = 0;
// The form shows when not paired, or when "Pair with a new code" was chosen.
let wantNewCode = false;
// "Forget pairing" asks once more, here.
let sure = false;

/** What the link says about itself (background.js), as one line and one sentence. */
function words(state) {
  if (state === 'Connected') return ['Connected', ''];
  if (state === 'Paused')
    return ['Paused', "Chats can't open, read or click anything here while this is paused. Their tabs stay open."];
  if (state === 'Not paired')
    return ['Not paired', 'Pair once and your chats can open and read pages here, only in their own tab group.'];
  if (state === 'Connecting...') return ['Connecting...', ''];
  if (/refused/.test(state)) return ['Pair again', "Nightport didn't take the last code. Paste the one it shows now."];
  if (state.startsWith("Can't reach"))
    return [
      "Can't reach Nightport",
      'Open Nightport on this computer, with Settings, Browser turned on. It connects by itself.',
    ];
  if (/turned the connection down/.test(state)) return ['Not connected', `${state} It tries again by itself.`];
  if (state.startsWith('Something other')) return ['Not connected', state];
  return [state, ''];
}

function finishPairing(ok, error) {
  pairingSince = 0;
  clearTimeout(pairTimer);
  $('pair').disabled = false;
  $('pair').textContent = 'Pair';
  if (ok) {
    wantNewCode = false;
    $('code').value = '';
    $('error').textContent = '';
    $('done').hidden = false;
  } else {
    $('error').textContent = error;
  }
}

/** The tabs chats have open in the Nightport group. */
async function groupTabs() {
  const { groupId } = await chrome.storage.session.get('groupId');
  if (typeof groupId !== 'number') return [];
  return chrome.tabs.query({ groupId }).catch(() => []);
}

async function show() {
  const { state, stateAt, paused, pairing } = await chrome.storage.local.get(['state', 'stateAt', 'paused', 'pairing']);
  const now =
    paused && pairing
      ? 'Paused'
      : !pairing
        ? 'Not paired'
        : state && state !== 'Paused' && state !== 'Not paired'
          ? state
          : 'Connecting...';
  const connected = now === 'Connected';

  // The answer to a Pair just pressed: connected, or the reason it isn't.
  if (pairingSince && (stateAt || 0) >= pairingSince && now !== 'Connecting...') {
    if (connected) finishPairing(true);
    else if (/refused|turned the connection down|Something other/.test(now)) finishPairing(false, words(now)[1]);
  }

  const [line, detail] = words(now);
  if ($('state').textContent !== line) $('state').textContent = line;
  $('detail').textContent = detail;
  $('line').className = connected ? 'ok' : pairing && !paused && now !== 'Connecting...' ? 'warn' : '';
  if (!connected) $('done').hidden = true;
  $('detail').hidden = !detail || !$('done').hidden;
  $('card').hidden = $('detail').hidden && $('done').hidden;

  const form = !pairing || wantNewCode || Boolean(pairingSince) || /refused/.test(now);
  $('pairForm').hidden = !form;
  $('pairCancel').hidden = !wantNewCode || Boolean(pairingSince);
  $('update').hidden = !pairing || form || chrome.runtime.getManifest().version === VERSION;
  $('paused').hidden = now !== 'Paused' || form;
  $('main').hidden = !connected || form;
  $('pause').checked = !paused;
  $('sure').hidden = !sure || !pairing || wantNewCode;
  // Rarely needed: with the sites while it's connected, always there while it isn't.
  $('foot').hidden =
    !pairing || wantNewCode || Boolean(pairingSince) || sure || (!$('main').hidden && panel !== 'sites');
  $('repair').hidden = form;
  if (!$('main').hidden) await showPanel();
}

// ---- Nightport's answers to what I press here ----

async function nightport(name, body = {}) {
  const r = await chrome.runtime.sendMessage({ type: 'ask-nightport', name, body });
  if (!r) throw new Error('The extension is starting again. Try once more.');
  if (r.error) throw new Error(r.error);
  return r.ok;
}

const PANELS = ['page', 'watch', 'sites'];
let panel = 'page';
// What is in the boxes, kept while the browser is open: picking a part closes this popup.
let kept = { question: '', to: '', shot: false, asked: null };
let page = null;
let info = null;
let sending = false;

const keep = (more) => {
  kept = { ...kept, ...more };
  return chrome.storage.session.set({ popup: { ...kept, panel } });
};

/** An element with words in it: what a page or a chat says is only ever put in as text. */
function el(tag, words, cls) {
  const e = document.createElement(tag);
  if (words !== undefined) e.textContent = words;
  if (cls) e.className = cls;
  return e;
}

const siteOf = (url) => {
  try {
    const u = new URL(url);
    return /^https?:$/.test(u.protocol) ? u.hostname.replace(/^www\./, '') : '';
  } catch {
    return '';
  }
};

const ago = (at) => {
  const m = Math.round((Date.now() - at) / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return m === 1 ? '1 minute ago' : `${m} minutes ago`;
  const h = Math.round(m / 60);
  return h === 1 ? '1 hour ago' : `${h} hours ago`;
};

let started = null;
/** Once per opening: the page I'm on, what I had typed, and what Nightport knows. */
function start() {
  started ??= (async () => {
    const { popup, picked } = await chrome.storage.session.get(['popup', 'picked']);
    if (popup) ({ panel, ...kept } = popup);
    if (!PANELS.includes(panel)) panel = 'page';
    [page] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (picked && page && picked.tabId === page.id && picked.url === page.url) {
      page.picked = picked.text;
      panel = 'page';
    }
    await chrome.action.setBadgeText({ text: '' });
    $('question').value = kept.question;
    $('shot').setAttribute('aria-pressed', String(kept.shot));
    await load();
    if (kept.asked) void follow();
  })();
  return started;
}

/** My chats, my sites, and what kind of page this is. */
async function load() {
  try {
    info = await nightport('info', { url: page?.url ?? '' });
    $('askError').textContent = '';
  } catch (e) {
    info = null;
    $('askError').textContent = e.message;
  }
  const to = $('to');
  to.replaceChildren(new Option('A new chat', ''));
  for (const c of info?.chats ?? []) to.append(new Option(`${c.title} (${c.project})`, String(c.id)));
  to.value = kept.to;
  if (to.selectedIndex < 0) to.value = '';
}

async function showPanel() {
  await start();
  for (const p of PANELS) {
    const on = p === panel;
    $(`tab-${p}`).setAttribute('aria-selected', String(on));
    $(`tab-${p}`).tabIndex = on ? 0 : -1;
    $(`panel-${p}`).hidden = !on;
  }
  if (panel === 'page') showPage();
  else if (panel === 'watch') await showWatch();
  else showSites();
}

for (const p of PANELS) {
  $(`tab-${p}`).addEventListener('click', () => {
    panel = p;
    void keep({});
    show();
  });
  $(`tab-${p}`).addEventListener('keydown', (e) => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
    if (!step) return;
    e.preventDefault();
    const next = $(`tab-${PANELS[(PANELS.indexOf(p) + step + PANELS.length) % PANELS.length]}`);
    next.click();
    next.focus();
  });
}

// ---- This page ----

function showPage() {
  const site = siteOf(page?.url ?? '');
  $('pageTitle').textContent = page?.title || site || 'This tab';
  $('pageNote').textContent = site
    ? `${site}. It is read only when you press Ask.`
    : "This tab isn't a web page, so there is nothing to ask about. Open one and come back.";
  $('askForm').hidden = !site;
  const part = page?.picked;
  $('picked').hidden = !part;
  if (part) $('pickedText').textContent = `Only this part: ${part.length > 140 ? `${part.slice(0, 140)}...` : part}`;
  $('pick').textContent = part ? 'Pick another part' : 'Pick a part';
  $('ask').disabled = sending;
  $('ask').textContent = sending ? 'Sending...' : 'Ask';
}

for (const b of document.querySelectorAll('[data-words]'))
  b.addEventListener('click', () => {
    $('question').value = b.dataset.words;
    $('askError').textContent = '';
    void keep({ question: b.dataset.words });
    $('question').focus();
  });
$('question').addEventListener('input', () => {
  $('askError').textContent = '';
  void keep({ question: $('question').value });
});
$('question').addEventListener('keydown', (e) => {
  if (e.key !== 'Enter' || e.shiftKey || e.isComposing) return;
  e.preventDefault();
  $('askForm').requestSubmit();
});
$('to').addEventListener('change', () => void keep({ to: $('to').value }));
$('shot').addEventListener('click', () => {
  void keep({ shot: !kept.shot });
  $('shot').setAttribute('aria-pressed', String(kept.shot));
});
$('pick').addEventListener('click', async () => {
  await keep({ question: $('question').value });
  await chrome.runtime.sendMessage({ type: 'pick', tab: page.id });
  window.close();
});
$('wholePage').addEventListener('click', async () => {
  await chrome.storage.session.remove('picked');
  delete page.picked;
  showPage();
  $('pick').focus();
});

/** The words of the page as I see them, read now. Passwords and what is typed in fields are not in it. */
async function pageWords() {
  const [got] = await chrome.scripting.executeScript({
    target: { tabId: page.id },
    func: () => ({ url: location.href, title: document.title, text: document.body?.innerText.slice(0, 60000) ?? '' }),
  });
  return got.result;
}

async function ask(sure) {
  if (sending) return;
  $('askError').textContent = '';
  $('askSure').hidden = true;
  if (!$('question').value.trim()) {
    $('askError').textContent = 'Write a question first.';
    $('question').focus();
    return;
  }
  sending = true;
  showPage();
  try {
    let seen;
    try {
      seen = await pageWords();
    } catch {
      throw new Error("The browser doesn't let extensions read this page.");
    }
    // It may have gone somewhere else since I opened this: what kind of page it is, is asked again.
    page.url = seen.url;
    page.title = seen.title;
    await load();
    if (!info) return;
    if (info.guarded && !sure) {
      $('askSure').hidden = false;
      $('askNot').focus();
      return;
    }
    let picture;
    if (kept.shot) {
      // The picture is of whatever tab is in front: it has to be this page before it and after it.
      const inFront = async () => {
        const [tab] = await chrome.tabs.query({ active: true, windowId: page.windowId });
        return tab?.id === page.id && (await pageWords()).url === seen.url;
      };
      const before = await inFront();
      picture = before && (await chrome.tabs.captureVisibleTab(page.windowId, { format: 'jpeg', quality: 80 }));
      if (!picture || !(await inFront())) throw new Error('The page changed before its picture was taken. Ask again.');
    }
    const asked = await nightport('ask', {
      question: $('question').value,
      chatId: $('to').value ? Number($('to').value) : null,
      url: seen.url,
      title: seen.title,
      page: page.picked ?? seen.text,
      part: Boolean(page.picked),
      picture,
      sure: sure === true,
    });
    $('question').value = '';
    delete page.picked;
    await chrome.storage.session.remove('picked');
    await keep({ question: '', asked });
    void follow();
    // Below the box, where a small popup may not reach: bring it into view.
    $('reply').scrollIntoView({ block: 'start' });
  } catch (e) {
    $('askError').textContent = e.message;
  } finally {
    sending = false;
    showPage();
  }
}
$('askForm').addEventListener('submit', (e) => {
  e.preventDefault();
  void ask(false);
});
$('askAnyway').addEventListener('click', () => void ask(true));
$('askNot').addEventListener('click', () => {
  $('askSure').hidden = true;
  $('question').focus();
});

const STATES = {
  queued: 'Waiting: that chat is busy. It goes when the chat is free.',
  paused: 'That chat is paused. Carry on with it in Nightport.',
  working: 'Answering...',
  'needs-you': 'It wants to do something first. Say yes or no in Nightport.',
  done: '',
  failed: "It couldn't answer.",
};

let following = null;
/** The answer to my last question, as it is written. */
async function follow() {
  const { asked } = kept;
  if (!asked || following === asked.id) return;
  following = asked.id;
  $('reply').hidden = false;
  $('replyTitle').textContent = asked.title;
  $('replyText').replaceChildren();
  $('replyState').textContent = 'Sent.';
  while (following === asked.id) {
    let a;
    try {
      a = await nightport('answer', { id: asked.id });
    } catch (e) {
      $('replyState').textContent = e.message;
      break;
    }
    $('replyState').textContent = STATES[a.state] ?? '';
    $('replyState').hidden = !STATES[a.state];
    if (a.text) $('replyText').replaceChildren(...written(a.text));
    if (a.state === 'done' || a.state === 'failed') break;
    await new Promise((r) => setTimeout(r, 1000));
  }
  if (following === asked.id) following = null;
}

/** Bold and code in a line. Everything else stays the plain words it is. */
function inline(into, words) {
  for (const bit of words.split(/(\*\*[^*]+\*\*|`[^`]+`)/)) {
    if (/^\*\*.+\*\*$/.test(bit)) into.append(el('strong', bit.slice(2, -2)));
    else if (/^`.+`$/.test(bit)) into.append(el('code', bit.slice(1, -1)));
    else if (bit) into.append(bit);
  }
  return into;
}

/** An answer's Markdown, as far as a small window needs it: headings, lists, code, paragraphs. */
function written(text) {
  const out = [];
  let list = null;
  let code = null;
  for (const line of text.split('\n')) {
    if (/^\s*```/.test(line)) {
      if (code) code = null;
      else out.push((code = el('pre', '')));
      list = null;
      continue;
    }
    if (code) {
      code.textContent += `${line}\n`;
      continue;
    }
    const item = /^\s*([-*]|\d+[.)])\s+(.*)$/.exec(line);
    if (item) {
      const tag = /\d/.test(item[1]) ? 'ol' : 'ul';
      if (!list || list.localName !== tag) out.push((list = el(tag)));
      list.append(inline(el('li'), item[2]));
      continue;
    }
    if (!line.trim()) continue;
    list = null;
    const head = /^#{1,6}\s+(.*)$/.exec(line);
    out.push(head ? el('h3', head[1].replace(/\*\*/g, '')) : inline(el('p'), line));
  }
  return out;
}

$('openChat').addEventListener('click', async () => {
  try {
    await nightport('open', { id: kept.asked.id });
    window.close();
  } catch (e) {
    $('replyState').hidden = false;
    $('replyState').textContent = e.message;
  }
});

// ---- Watch ----

async function showWatch() {
  const tabs = await groupTabs();
  const { log = [] } = await chrome.storage.session.get('log');
  // Drawn again after each step a chat takes: the button I was on keeps the focus.
  const on = $('tabs').contains(document.activeElement) ? document.activeElement.getAttribute('aria-label') : null;
  $('tabCount').textContent = tabs.length
    ? `Chats have ${tabs.length === 1 ? '1 tab' : `${tabs.length} tabs`} open`
    : 'Chats have no tabs open';
  $('closeAll').hidden = tabs.length < 2;
  $('tabs').replaceChildren(
    ...tabs.map((t) => {
      const row = el('li', undefined, 'row');
      const words = el('div', t.title || siteOf(t.url) || 'New tab');
      words.append(el('small', siteOf(t.url)));
      const go = el('button', 'Show');
      const close = el('button', 'Close', 'quiet');
      for (const [b, what] of [
        [go, 'Show'],
        [close, 'Close'],
      ]) {
        b.type = 'button';
        b.setAttribute('aria-label', `${what} ${t.title || siteOf(t.url)}`);
      }
      go.addEventListener('click', () => void showTab(t));
      close.addEventListener('click', async () => {
        await chrome.tabs.remove(t.id).catch(() => undefined);
        await showWatch();
        ($('tabs').querySelector('button') ?? $('pause')).focus();
      });
      row.append(words, go, close);
      return row;
    }),
  );
  if (on) [...$('tabs').querySelectorAll('button')].find((b) => b.getAttribute('aria-label') === on)?.focus();
  $('noLog').hidden = log.length > 0;
  $('log').replaceChildren(
    ...log.slice(0, 12).map((l) => {
      const row = el('li', undefined, 'row');
      const words = el('div', l.ok ? l.what : `${l.what}: it didn't work`);
      words.append(el('small', [l.site, ago(l.at)].filter(Boolean).join(', ')));
      row.append(words);
      return row;
    }),
  );
}

async function showTab(t) {
  await chrome.tabGroups.update(t.groupId, { collapsed: false });
  await chrome.tabs.update(t.id, { active: true });
  await chrome.windows.update(t.windowId, { focused: true });
  window.close();
}

$('closeAll').addEventListener('click', async () => {
  await chrome.tabs.remove((await groupTabs()).map((t) => t.id)).catch(() => undefined);
  await showWatch();
  $('pause').focus();
});

// ---- Sites ----

function showSites() {
  const sites = info?.sites ?? [];
  $('noSites').hidden = sites.length > 0;
  $('sites').replaceChildren(
    ...sites.map((s) => {
      const row = el('li', undefined, 'row');
      const off = el('button', 'Remove');
      off.type = 'button';
      off.setAttribute('aria-label', `Remove ${s}`);
      off.addEventListener('click', () => void setSite(s, false));
      row.append(el('div', s), off);
      return row;
    }),
  );
  const here = info?.site;
  $('allowSite').hidden = !here || info.listed || info.guarded;
  $('allowSite').textContent = `Allow ${here}`;
}

async function setSite(site, allow) {
  $('siteNote').textContent = allow ? 'Nightport is asking you to confirm.' : '';
  try {
    const { sites } = await nightport('site', { site, allow });
    $('siteNote').textContent = allow
      ? sites.includes(site)
        ? `${site} is allowed.`
        : 'Not added.'
      : `${site} is off the list.`;
    await load();
  } catch (e) {
    $('siteNote').textContent = e.message;
  }
  showSites();
}
$('allowSite').addEventListener('click', () => void setSite(info.site, true));

$('pairForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('error').textContent = '';
  $('done').hidden = true;
  const code = $('code').value.trim();
  if (!code) {
    $('error').textContent = 'Paste the code first.';
    $('code').focus();
    return;
  }
  pairingSince = Date.now();
  $('pair').disabled = true;
  $('pair').textContent = 'Pairing...';
  const r = await chrome.runtime.sendMessage({ type: 'pair', code });
  if (!r || !r.ok) {
    finishPairing(false, (r && r.error) || 'Pairing failed.');
    show();
    return;
  }
  // Nightport answers within a few seconds; say so if it doesn't.
  pairTimer = setTimeout(() => {
    if (pairingSince)
      finishPairing(
        false,
        'Nightport didn\'t answer. Is it open, with "Let chats use my browser" on in Settings, Browser?',
      );
    show();
  }, 15000);
  show();
});

$('repair').addEventListener('click', () => {
  wantNewCode = true;
  $('done').hidden = true;
  show().then(() => $('code').focus());
});

$('pairCancel').addEventListener('click', () => {
  wantNewCode = false;
  $('code').value = '';
  $('error').textContent = '';
  show().then(() => $('repair').focus());
});

$('pause').addEventListener('change', async () => {
  await chrome.runtime.sendMessage({ type: 'pause', paused: !$('pause').checked });
  show();
});

$('resume').addEventListener('click', async () => {
  await chrome.runtime.sendMessage({ type: 'pause', paused: false });
  show();
});

$('reload').addEventListener('click', async () => {
  // The group's id is forgotten on a reload: kept for the moment it takes (background.js picks it up).
  const { groupId } = await chrome.storage.session.get('groupId');
  if (typeof groupId === 'number') await chrome.storage.local.set({ keepGroup: { id: groupId, at: Date.now() } });
  chrome.runtime.reload();
});

$('forget').addEventListener('click', () => {
  sure = true;
  show().then(() => $('forgetNo').focus());
});

$('forgetNo').addEventListener('click', () => {
  sure = false;
  show().then(() => $('forget').focus());
});

$('forgetYes').addEventListener('click', async () => {
  await chrome.runtime.sendMessage({ type: 'forget' });
  sure = false;
  wantNewCode = false;
  $('done').hidden = true;
  show();
});

chrome.storage.onChanged.addListener(() => void show());
show();

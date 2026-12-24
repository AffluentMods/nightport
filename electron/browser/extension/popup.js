'use strict';

const $ = (id) => document.getElementById(id);

// This page is read from disk each time it opens, so after an update it can be newer than the
// extension the browser still runs: then it offers to reload it. In step with manifest.json (a test
// checks).
const VERSION = '1.6.0';

// After Pair: when it started, so only a state written after it counts as its answer.
let pairingSince = 0;
let pairTimer = 0;
// The form shows when not paired, or when "Pair with a new code" was chosen.
let wantNewCode = false;
// "Forget pairing" asks once more, here.
let sure = false;

/** What the link says about itself (background.js), as one line and one sentence. */
function words(state) {
  if (state === 'Connected')
    return ['Connected', 'Your chats can open and read pages here, only in their own tab group.'];
  if (state === 'Paused') return ['Paused', "Chats can't use this browser while this is off."];
  if (state === 'Not paired')
    return ['Not paired', 'Pair once and your chats can open and read pages here, only in their own tab group.'];
  if (state === 'Connecting...') return ['Connecting...', ''];
  if (/refused/.test(state)) return ['Pair again', "Nightport didn't take the last code. Paste the one it shows now."];
  if (state.startsWith("Can't reach"))
    return [
      "Can't reach Nightport",
      'Open Nightport on this PC, with Settings, Browser turned on. It connects by itself.',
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
  const tabs = await groupTabs();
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

  const form = !pairing || wantNewCode || Boolean(pairingSince) || /refused/.test(now);
  $('pairForm').hidden = !form;
  $('pairCancel').hidden = !wantNewCode || Boolean(pairingSince);
  $('actions').hidden = !pairing || form;
  $('update').hidden = chrome.runtime.getManifest().version === VERSION;
  $('pause').checked = !paused;
  $('tabs').hidden = tabs.length === 0;
  $('tabCount').textContent = `Your chats have ${tabs.length === 1 ? '1 tab' : `${tabs.length} tabs`} open`;
  $('sure').hidden = !sure || !pairing || wantNewCode;
  $('foot').hidden = !pairing || wantNewCode || Boolean(pairingSince) || sure;
  $('repair').hidden = form;
}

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

$('showTabs').addEventListener('click', async () => {
  const tabs = await groupTabs();
  if (!tabs.length) return void show();
  const last = tabs.reduce((a, b) => ((b.lastAccessed || 0) > (a.lastAccessed || 0) ? b : a));
  await chrome.tabGroups.update(last.groupId, { collapsed: false });
  await chrome.tabs.update(last.id, { active: true });
  await chrome.windows.update(last.windowId, { focused: true });
  window.close();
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

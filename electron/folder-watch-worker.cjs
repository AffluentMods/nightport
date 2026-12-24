// Keeps the system's watches on folders for watches.ts, in a thread of its own: Node looks at each name that
// changed on the disk before it says it. Names that count for nothing (Worth) end here, the others go over
// together.
'use strict';
const { accessSync, constants, watch } = require('node:fs');
const path = require('node:path');
const { parentPort } = require('node:worker_threads');

/** So long names are gathered before they go over. */
const TOGETHER_MS = 100;
/** And so long until it's said that something changed that counts for nothing: whoever listens knows the watch works. */
const REST_MS = 5000;

const linux = process.platform === 'linux';

/** By number: the watch, and what it named since the last time. */
const open = new Map();

/** An error as plain facts: sent as it is, it would lose its code. */
const facts = (e) => (e instanceof Error ? { ...e, name: e.name, message: e.message } : { message: String(e) });

const always = (worth, rel) => rel.split(/[\\/]/, 1)[0].toLowerCase() === worth.always;

/** Whether nothing in this place counts. */
const never = (worth, rel) =>
  !always(worth, rel) && rel.split(/[\\/]/).some((name) => name.startsWith('.') || worth.never.includes(name));

/** Whether this can't be looked at: somebody else's folder, or a link to itself. */
const shut = (abs) => {
  try {
    accessSync(abs, constants.R_OK);
    return false;
  } catch (e) {
    return e.code !== 'ENOENT';
  }
};

const counts = (worth, event, rel) => {
  if (always(worth, rel)) return true;
  if (never(worth, rel)) return false;
  if (/\.(md|markdown)$/i.test(rel)) return true;
  // Another kind of file that changed; or one that came or went, unless a folder here may have such a name.
  return event === 'rename' && !rel.endsWith('.tmp') && (worth.dotted || !/\.[A-Za-z0-9]{1,8}$/.test(rel));
};

function say(n, one) {
  clearTimeout(one.timer);
  one.timer = null;
  if (!one.names.size && !one.lost) return;
  parentPort.postMessage({ n, names: [...one.names], lost: one.lost });
  one.names = new Map();
  one.lost = false;
}

function end(n) {
  const one = open.get(n);
  if (!one) return;
  open.delete(n);
  clearTimeout(one.timer);
  clearTimeout(one.rest);
  one.watcher.close();
}

function begin({ n, dir, recursive, worth }) {
  const one = { watcher: null, names: new Map(), lost: false, timer: null, rest: null };
  // Linux has no such watch of its own: Node lists every folder, and for each file deleted goes through that list.
  // One it can't look at would end the watch.
  const pass = (rel) => (worth && never(worth, rel)) || shut(path.join(dir, rel));
  const ignore = linux && recursive ? { ignore: pass } : {};
  one.watcher = watch(dir, { recursive, ...ignore }, (event, rel) => {
    if (open.get(n) !== one) return;
    // The end of the folder itself. Windows says so tens of thousands of times a second (watch-folder.ts). Linux
    // says it once, and the watch is deaf from then on: also when the folder is back before anybody asks.
    if (rel !== null && (path.isAbsolute(rel) || (linux && recursive && !rel && event === 'rename'))) {
      say(n, one);
      end(n);
      return parentPort.postMessage({ n, over: true });
    }
    if (rel === null) one.lost = true;
    else if (rel && worth && !counts(worth, event, rel)) {
      one.rest ??= setTimeout(() => {
        one.rest = null;
        one.names.set('.', 'change');
        say(n, one);
      }, REST_MS);
      return;
    } else if (one.names.get(rel) !== 'rename') one.names.set(rel, event);
    one.timer ??= setTimeout(() => say(n, one), TOGETHER_MS);
  });
  open.set(n, one);
  one.watcher.on('error', (e) => {
    if (open.get(n) !== one) return;
    say(n, one);
    end(n);
    parentPort.postMessage({ n, over: true, error: facts(e) });
  });
}

/** What it saw until now, and what the system still holds back: that comes with the next turns of this thread. */
function tell(n) {
  setImmediate(() =>
    setImmediate(() => {
      const one = open.get(n);
      if (one) say(n, one);
      parentPort.postMessage({ n, told: true });
    }),
  );
}

// On Linux Node throws out of a watch when something new can't be watched (no watches left, a folder that was closed
// just then). The watches go on, but one of them may have missed something, and it isn't said which.
let said = false;
process.on('uncaughtException', (e) => {
  if (!said) parentPort.postMessage({ n: 0, trouble: String(e?.message ?? e) });
  said = true;
  for (const [n, one] of open) {
    one.lost = true;
    one.timer ??= setTimeout(() => say(n, one), TOGETHER_MS);
  }
});

parentPort.on('message', (job) => {
  if (job.close) return end(job.n);
  if (job.tell) return tell(job.n);
  try {
    begin(job);
    parentPort.postMessage({ n: job.n, open: true });
  } catch (e) {
    parentPort.postMessage({ n: job.n, over: true, error: facts(e) });
  }
});

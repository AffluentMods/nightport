// Does what touches a project's own disk for the store of saved copies: lists, reads, writes back. Four of these
// run at once (hands.ts), and one that hangs on a slow network drive is let go without the store hanging too.
'use strict';
const { workerData } = require('node:worker_threads');
const { createCipheriv, createHmac, randomBytes } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { constants: zlib, zstdCompressSync } = require('node:zlib');
const { constants } = fs;

const { port, signal, key, never, except } = workerData;
const WIN = process.platform === 'win32';
const MB = 1024 * 1024;
/** After so many files or so long a walk hands the rest of the folders back, for the others to share. */
const WALK_FILES = 1500;
const WALK_MS = 100;
/** A folder with more files than this is listed in parts. */
const PART = 2000;
const FAST = { params: { [zlib.ZSTD_c_compressionLevel]: 1 } };

const long = (p) => path.toNamespacedPath(p);
const fold = (p) => (WIN ? p.toLowerCase() : p);
const fail = (code) => Object.assign(new Error(code), { code });
/** Not through a link, where the system can be told so. */
const NOFOLLOW = constants.O_NOFOLLOW ?? 0;

/** The same folder by another name has the same one: over a network path to this PC, or by a second mount. */
const idOf = (st) => (st.ino ? `${st.dev}:${st.ino}` : '');

/** An undo writes file by file: for so long it isn't found out again where the app's own folders are. */
const OWN_MS = 200;
let ownNow = null;
let ownAt = 0;

/**
 * The app's own folders, by where they really are right now: one may have been made, or moved behind a link, since
 * the store opened. True: nothing in it is ever copied or written. False: a folder in one of them that isn't its data.
 */
function own() {
  if (ownNow && performance.now() - ownAt < OWN_MS) return ownNow;
  const by = new Map();
  for (const [dirs, is] of [
    [never, true],
    [except, false],
  ])
    for (const dir of dirs) {
      let at = path.resolve(dir);
      try {
        at = real(at);
        by.set(idOf(fs.lstatSync(long(at), { bigint: true })), is);
      } catch {
        // Not there yet: its name is enough.
      }
      by.set(fold(at), is);
    }
  by.delete('');
  [ownNow, ownAt] = [by, performance.now()];
  return by;
}

/** Whether this place, as the store notes it, is one of them or lies in one, however deep: the nearest one around it says so. */
function isOwn(at, by, seen) {
  const had = seen.get(at);
  if (had !== undefined) return had;
  let is = by.get(fold(at));
  if (is === undefined)
    try {
      is = by.get(idOf(fs.lstatSync(long(at), { bigint: true })));
    } catch {
      // Not there: what is around it says it.
    }
  const up = path.dirname(at);
  is ??= up !== at && isOwn(up, by, seen);
  seen.set(at, is);
  return is;
}

/** Folders a program makes again by itself. Only ones that can be told for sure: "out" may hold a person's work. */
function madeAgain(name, names) {
  if (name === 'node_modules' || name === '__pycache__') return true;
  if (name === 'Library') return names.has('ProjectSettings');
  if (name === 'Intermediate' || name === 'DerivedDataCache') return [...names].some((n) => n.endsWith('.uproject'));
  return false;
}

/** size, mtime, ctime, blocks, mode: five numbers a file. Size -1: it is gone, or no file. */
function facts(dir, names) {
  const out = new Float64Array(names.length * 5);
  for (let i = 0; i < names.length; i++) {
    let st = null;
    try {
      st = fs.lstatSync(long(path.join(dir, names[i])));
    } catch {
      // Gone since the folder was listed.
    }
    if (st?.isFile()) out.set([st.size, st.mtimeMs, st.ctimeMs, st.blocks ?? 1, st.mode], i * 5);
    else out[i * 5] = -1;
  }
  return out;
}

/** One folder: its files with their facts, the folders in it, and what is left out and why. */
function list(dir, root) {
  const all = fs.readdirSync(long(dir), { withFileTypes: true });
  const names = new Set(all.map((e) => e.name));
  // Folders that say so themselves: caches, and Python's own environments.
  if (!root && (names.has('CACHEDIR.TAG') || names.has('pyvenv.cfg'))) return { dir, again: true };
  const files = [];
  const subs = [];
  const odd = [];
  for (const e of all) {
    let kind = e.isFile() ? 'file' : e.isDirectory() ? 'dir' : e.isSymbolicLink() ? 'link' : '';
    // A file or folder of a cloud drive can look like a link in the list, and is none.
    if (kind === 'link')
      try {
        const st = fs.lstatSync(long(path.join(dir, e.name)));
        if (st.isFile()) kind = 'file';
        else if (st.isDirectory()) kind = 'dir';
      } catch {
        continue;
      }
    if (kind === 'file') files.push(e.name);
    else if (kind === 'link')
      try {
        odd.push([e.name, 'link', fs.readlinkSync(long(path.join(dir, e.name)))]);
      } catch {
        // Gone since the folder was listed.
      }
    else if (kind === 'dir') {
      if (e.name === '.git') odd.push([e.name, 'git']);
      else if (madeAgain(e.name, names)) odd.push([e.name, 'again']);
      else subs.push(e.name);
    }
  }
  const facted = files.length > PART ? null : facts(dir, files);
  return { dir, names: files.join('\0'), count: files.length, facts: facted, subs, odd };
}

/** `one`: only these folders, not what is in them. */
function walk({ dirs, root, one }) {
  const from = performance.now();
  const lists = [];
  const todo = [...dirs];
  const rest = [];
  const ours = own();
  let n = 0;
  while (todo.length && n < WALK_FILES && performance.now() - from < WALK_MS) {
    const dir = todo.pop();
    n += 20;
    try {
      // It was a folder when the one around it was listed. What is behind a link is not the project's.
      if (dir !== root) {
        const st = fs.lstatSync(long(dir), { bigint: true });
        if (st.isSymbolicLink()) throw fail('ENOENT');
        if (ours.get(fold(dir)) ?? ours.get(idOf(st))) {
          lists.push({ dir, own: true });
          continue;
        }
      }
      const l = list(dir, dir === root);
      lists.push(l);
      n += l.count ?? 0;
      for (const s of l.subs ?? []) (one ? rest : todo).push(path.join(dir, s));
    } catch (e) {
      lists.push({ dir, error: e.code ?? 'UNKNOWN' });
    }
  }
  return { lists, rest: [...rest, ...todo] };
}

/** A file's bytes as the store keeps them: named by their hash, squeezed and encrypted. */
function pack(data) {
  const hash = createHmac('sha256', key).update(data).digest('hex');
  let body = data;
  let packed = 0;
  if (data.length > 64) {
    // A picture or a zip gets no smaller: a taste of it tells.
    const worth = data.length < MB || zstdCompressSync(data.subarray(0, 65536), FAST).length < 60000;
    const small = worth ? zstdCompressSync(data, FAST) : data;
    if (small.length < data.length * 0.95) [body, packed] = [small, 1];
  }
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key, iv);
  return { hash, packed, raw: data.length, body: Buffer.concat([iv, c.update(body), c.final(), c.getAuthTag()]) };
}

function readWhole(file) {
  const fd = fs.openSync(long(file), constants.O_RDONLY | NOFOLLOW);
  try {
    for (let again = 0; ; again++) {
      const st = fs.fstatSync(fd);
      let data = Buffer.allocUnsafeSlow(st.size);
      let at = 0;
      for (let n; at < st.size && (n = fs.readSync(fd, data, at, st.size - at, at)) > 0; ) at += n;
      data = data.subarray(0, at);
      const now = fs.fstatSync(fd);
      // Written to while it was read: once more. After that the older time stands, so the next look reads it again.
      if (again || (now.size === st.size && now.mtimeMs === st.mtimeMs && at === st.size)) return { st, data };
    }
  } finally {
    fs.closeSync(fd);
  }
}

/** Where a path really leads: one spelling for each file, also for one that is not there (yet). */
function real(file, links = 0) {
  const rest = [];
  for (let at = path.resolve(file); ; ) {
    try {
      const base = fs.realpathSync.native(at);
      // The prefix for long paths stays out of the store's list.
      return path.join(base.replace(/^\\\\\?\\UNC\\/, '\\\\').replace(/^\\\\\?\\/, ''), ...rest);
    } catch (e) {
      const up = path.dirname(at);
      if (up === at || !['ENOENT', 'ENOTDIR'].includes(e.code)) throw e;
      // A link to something that isn't there: who writes through it makes that.
      const to = target(at);
      if (to !== null) {
        if (links > 40) throw fail('ELOOP');
        return path.join(real(path.resolve(real(up, links + 1), to), links + 1), ...rest);
      }
      // Windows takes "name." and "name " for "name". Node asks for just that, and hears that it isn't there.
      const name = path.basename(at).replace(WIN ? /[. ]+$/ : /$/, '');
      if (name && name !== path.basename(at)) {
        at = path.join(up, name);
        continue;
      }
      rest.unshift(path.basename(at));
      at = up;
    }
  }
}

/** What is at this very place, without following a link there. Null: nothing. */
function stat(file) {
  try {
    return fs.lstatSync(long(file));
  } catch (e) {
    if (e.code === 'ENOENT' || e.code === 'ENOTDIR') return null;
    throw e;
  }
}

/** Where the link at this place leads, or null when there is no link. */
const target = (file) => (stat(file)?.isSymbolicLink() ? fs.readlinkSync(long(file)) : null);

/**
 * The topmost link on the way to a folder whose path had none when the store noted it. Null when there still is
 * none: then a file in it is the one that was meant.
 */
function linkIn(dir, seen) {
  const had = seen?.get(dir);
  if (had !== undefined) return had;
  let found = null;
  let error = null;
  try {
    if (fold(real(dir)) !== fold(dir)) found = '';
  } catch (e) {
    [found, error] = ['', e];
  }
  if (found === '') {
    const way = [];
    for (let at = dir; path.dirname(at) !== at; at = path.dirname(at)) way.unshift(at);
    found = way.find((at) => target(at) !== null) ?? null;
    if (found === null && error) throw error;
  }
  seen?.set(dir, found);
  return found;
}

const copy = ({ files }) => {
  const seen = new Map();
  const [ours, owned] = [own(), new Map()];
  return files.map((file) => {
    try {
      if (linkIn(path.dirname(file), seen) || target(file) !== null) return { error: 'ENOENT' };
      if (isOwn(file, ours, owned)) return { error: 'EOWN' };
      const { st, data } = readWhole(file);
      return { ...pack(data), facts: [st.size, st.mtimeMs, st.ctimeMs, st.blocks ?? 1, st.mode] };
    } catch (e) {
      return { error: e.code ?? 'UNKNOWN' };
    }
  });
};

/** The places a path that a tool names stands for: the file it leads to, and the link there, when there is one. */
const where = ({ files }) =>
  files.map((asked) => {
    const file = path.resolve(asked);
    try {
      const at = path.join(real(path.dirname(file)), path.basename(file));
      if (target(at) === null) return [real(at)];
      try {
        return [at, real(at)];
      } catch {
        // It leads round in a circle, or nowhere: only the link itself can change.
        return [at];
      }
    } catch {
      return [file];
    }
  });

/** What is at these very places now. A link is a link there, and behind a link on the way is not that place. */
const states = ({ files }) => {
  const seen = new Map();
  const [ours, owned] = [own(), new Map()];
  return files.map((file) => {
    try {
      const moved = linkIn(path.dirname(file), seen);
      if (isOwn(file, ours, owned)) return { own: true };
      if (moved) return { moved };
      const link = target(file);
      if (link !== null) return { target: link };
      return { facts: [...facts(path.dirname(file), [path.basename(file)])] };
    } catch (e) {
      return { error: e.code ?? 'UNKNOWN' };
    }
  });
};

/**
 * Right before a file is changed: it is still the place the store noted, and there is still what the plan saw.
 * Gives what is there. `now`: size and time, where a link leads, or null for no file.
 */
function stands(file, now) {
  if (isOwn(file, own(), new Map())) throw fail('EOWN');
  if (linkIn(path.dirname(file))) throw fail('ELINK');
  const st = stat(file);
  const as = st?.isSymbolicLink()
    ? fs.readlinkSync(long(file)) === now
    : st && !st.isDirectory()
      ? Array.isArray(now) && st.size === now[0] && st.mtimeMs === now[1]
      : now === null;
  if (!as) throw fail('ECHANGED');
  return st;
}

/** Takes away folders that hold nothing but empty folders. */
function clear(dir) {
  const all = fs.readdirSync(long(dir), { withFileTypes: true });
  if (all.some((e) => !e.isDirectory())) throw fail('ENOTEMPTY');
  for (const e of all) clear(path.join(dir, e.name));
  fs.rmdirSync(long(dir));
}

/** Whether there is anything but empty folders in it. Looked at first: half a folder is not taken away. */
const empty = (dir) =>
  fs.readdirSync(long(dir), { withFileTypes: true }).every((e) => e.isDirectory() && empty(path.join(dir, e.name)));

/**
 * Takes this name away: of a file, or a link and never what is behind it. Windows clears the read-only mark for it,
 * and the file's other names share that mark, so it is set again through one that is held open.
 */
function unlink(file, st) {
  const shared = WIN && st.nlink > 1 && !(st.mode & 0o200) && !st.isSymbolicLink();
  const fd = shared ? fs.openSync(long(file), 'r') : null;
  try {
    fs.unlinkSync(long(file));
    if (fd !== null) fs.fchmodSync(fd, st.mode);
  } finally {
    if (fd !== null) fs.closeSync(fd);
  }
}

/** Makes the place free for a file or a link. */
function free(file, st) {
  fs.mkdirSync(path.dirname(long(file)), { recursive: true });
  if (!st) return;
  if (!st.isDirectory()) return unlink(file, st);
  if (!empty(file)) throw fail('ENOTEMPTY');
  clear(file);
}

/**
 * In place: the file keeps its rights and its other properties, and a program that has it open keeps it. Not when it
 * has more names than this one: they may be outside the project, or the store's own, and would all get the new text.
 */
function write({ file, data, run, now }) {
  const at = long(file);
  const st = stands(file, now);
  const inPlace = st?.isFile() === true && st.nlink === 1;
  // A read-only mark goes for the moment of writing.
  const mode = st?.isFile() ? st.mode & 0o7777 : null;
  const shut = mode !== null && !(mode & 0o200);
  let fd;
  if (inPlace) {
    if (shut) fs.chmodSync(at, mode | 0o200);
    try {
      fd = fs.openSync(at, constants.O_RDWR | NOFOLLOW);
    } catch (e) {
      if (shut) fs.chmodSync(at, mode);
      throw e;
    }
  } else {
    free(file, st);
    fd = fs.openSync(at, 'wx', mode === null ? 0o666 : mode | 0o200);
  }
  try {
    const held = fs.fstatSync(fd);
    if (held.nlink > 1 || (st && inPlace && held.ino !== st.ino)) throw fail('ECHANGED');
    for (let done = 0; done < data.length; ) done += fs.writeSync(fd, data, done, data.length - done, done);
    fs.ftruncateSync(fd, data.length);
    let as = mode ?? held.mode & 0o7777;
    if (!WIN) as = run ? as | ((as & 0o444) >> 2) : as & ~0o111;
    if (as !== (held.mode & 0o7777)) fs.fchmodSync(fd, as);
  } catch (e) {
    if (inPlace && shut) fs.fchmodSync(fd, mode);
    throw e;
  } finally {
    fs.closeSync(fd);
  }
}

const ops = {
  walk,
  facts: ({ dir, names }) => facts(dir, names.split('\0')),
  copy,
  where,
  states,
  real: ({ file }) => real(file),
  own: ({ files }) => {
    const [ours, owned] = [own(), new Map()];
    return files.map((file) => isOwn(file, ours, owned));
  },
  /** Gives a big file a second name in the store. */
  link: ({ file, to }) => {
    if (isOwn(file, own(), new Map())) throw fail('EOWN');
    if (linkIn(path.dirname(file)) || !stat(file)?.isFile()) throw fail('ENOENT');
    if (!fs.existsSync(to)) fs.linkSync(long(file), to);
    const st = fs.lstatSync(long(file));
    return [st.size, st.mtimeMs, st.ctimeMs, st.blocks ?? 1, st.mode];
  },
  write,
  /** A big file comes back: its name for the one in the store again. */
  linkBack: ({ from, file, now }) => {
    free(file, stands(file, now));
    fs.linkSync(from, long(file));
  },
  /** A link comes back. On Windows one to a folder is a junction, which needs no rights. */
  relink: ({ file, target: to, now }) => {
    const st = stands(file, now);
    const there = fs.statSync(path.resolve(path.dirname(file), to), { throwIfNoEntry: false });
    free(file, st);
    const kind = there ? there.isDirectory() : path.isAbsolute(to);
    fs.symlinkSync(to, long(file), !kind ? 'file' : path.isAbsolute(to) ? 'junction' : 'dir');
  },
  remove: ({ file, now }) => {
    const st = stands(file, now);
    if (st && !st.isDirectory()) unlink(file, st);
  },
};

port.on('message', ({ n, job }) => {
  let answer;
  try {
    answer = { n, value: ops[job.op](job) ?? null };
  } catch (e) {
    answer = { n, error: e.code ?? String(e) };
  }
  port.postMessage(answer);
  Atomics.add(signal, 0, 1);
  Atomics.notify(signal, 0);
});

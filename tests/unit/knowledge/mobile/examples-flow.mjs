// What the examples on transfers, media, notifications, links and sync have to do. The servers, disks and clocks are
// stand-ins made here. ../../knowledge-examples.test.ts takes the code out of the pack and hands it in.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { bad, chance, range } from './check-tools.mjs';

/** A server as the draft describes it, with a connection that breaks wherever the test wants. */
function uploadServer({ size, breaks = () => null }) {
  const s = { uploads: new Map(), requests: 0, received: 0 };
  s.http = async (method, url, headers, body) => {
    s.requests++;
    const cut = breaks(method, s);
    if (cut === 'before') throw new Error('no connection');
    let answer;
    if (method === 'POST') {
      const at = `/up/${s.uploads.size + 1}`;
      s.uploads.set(at, { data: [], complete: false });
      answer = { status: 201, headers: { location: at, 'upload-complete': '?0' } };
    } else {
      const u = s.uploads.get(url);
      if (!u) return { status: 404, headers: {} };
      const state = () => ({ 'upload-offset': String(u.data.length), 'upload-complete': u.complete ? '?1' : '?0' });
      if (method === 'HEAD') answer = { status: 204, headers: state() };
      else if (Number(headers['upload-offset']) !== u.data.length) answer = { status: 409, headers: state() };
      else {
        const bytes = cut === 'half' ? body.slice(0, body.length >> 1) : body;
        u.data.push(...bytes);
        s.received += bytes.length;
        if (cut === 'half') throw new Error('cut in the middle');
        if (headers['upload-complete'] === '?1') u.complete = u.data.length === size;
        answer = { status: u.complete ? 200 : 204, headers: state() };
      }
    }
    if (cut === 'after') throw new Error('the answer is lost');
    return answer;
  };
  return s;
}

function fakeDisk(room = 1e9) {
  const files = new Map();
  const metas = new Map();
  return {
    files,
    metas,
    size: async (n) => files.get(n)?.length ?? 0,
    append: async (n, c) => void files.set(n, Buffer.concat([files.get(n) ?? Buffer.alloc(0), c])),
    read: async (n) => files.get(n) ?? Buffer.alloc(0),
    remove: async (n) => void files.delete(n),
    rename: async (a, b) => {
      files.set(b, files.get(a));
      files.delete(a);
    },
    free: async () => room,
    saveMeta: async (id, m) => void (m ? metas.set(id, m) : metas.delete(id)),
  };
}

/** A server for one file. o: { data, etag, noRanges, cut(sentInThisAnswer, o) }; it counts asked and sent. */
const fileServer = (o) => async (url, headers) => {
  o.asked = (o.asked ?? 0) + 1;
  o.sent ??= 0;
  const from = Number(/bytes=(\d+)-/.exec(headers.range ?? '')?.[1] ?? 0);
  const part = from > 0 && headers['if-range'] === o.etag && !o.noRanges;
  if (part && from >= o.data.length) return { status: 416, headers: {}, body: [] };
  const send = part ? o.data.subarray(from) : o.data;
  const place = `bytes ${from}-${o.data.length - 1}/${o.data.length}`;
  return {
    status: part ? 206 : 200,
    headers: { etag: o.etag, ...(part ? { 'content-range': place } : {}) },
    body: (async function* () {
      for (let i = 0; i < send.length; i += 50) {
        if (o.cut?.(i, o)) throw new Error('cut');
        const chunk = send.subarray(i, i + 50);
        o.sent += chunk.length;
        yield chunk;
      }
    })(),
  };
};

/** A server with rows, a log of changes, and cursors that can become too old. */
function rowServer(count) {
  const s = { rows: new Map(), log: [], oldest: 0, calls: [] };
  s.set = (id, data) => {
    s.rows.set(id, { id, version: s.log.length + 1, data, deleted: data === null });
    s.log.push(id);
  };
  s.alive = () => [...s.rows.values()].filter((r) => !r.deleted).sort((a, b) => (a.id < b.id ? -1 : 1));
  s.fetchFull = async (token) => {
    s.calls.push(JSON.stringify(token));
    s.during?.(token);
    const list = s.alive().filter((r) => token === null || r.id > token.after);
    const cursor = token?.cursor ?? `${s.log.length}c`;
    const items = list.slice(0, 3);
    return structuredClone({ items, next: list.length > 3 ? { after: items.at(-1).id, cursor } : null, cursor });
  };
  s.fetchChanges = async (cursor) => {
    const from = parseInt(cursor);
    if (from < s.oldest) throw Object.assign(new Error('old'), { gone: true });
    const ids = [...new Set(s.log.slice(from))].map((id) => s.rows.get(id)).sort((a, b) => a.version - b.version);
    const items = ids.slice(0, 2);
    const more = ids.length > 2;
    return structuredClone({ items, more, cursor: more ? `${items.at(-1).version}c` : `${s.log.length}c` });
  };
  s.fetchCount = async () => ({ total: s.alive().length, cursor: `${s.log.length}c` });
  for (const i of range(count)) s.set(`i${i}`, { n: i });
  return s;
}

export const flow = {
  'background-transfers/large-upload-resumes': async ({ sendFile }) => {
    const bytes = range(1000).map((i) => i % 251);
    const file = { id: 'a', size: 1000, slice: async (f, t) => bytes.slice(f, t) };
    const phone = (server, more = {}) => {
      const me = { state: more.state ?? {}, progress: [] };
      me.run = () =>
        sendFile({
          file,
          createAt: '/new',
          part: 100,
          http: server.http,
          wait: async () => {},
          onProgress: (n) => {
            me.progress.push(n);
            more.onProgress?.(n);
          },
          tries: more.tries,
          state: me.state,
          save: async (v) => void (me.state = v),
        });
      return me;
    };
    let s = uploadServer({ size: 1000 });
    let p = phone(s);
    assert.deepEqual(await p.run(), { accepted: true });
    assert.deepEqual(s.uploads.get('/up/1').data, bytes);
    assert.deepEqual(p.state, {});
    assert.deepEqual(
      p.progress,
      [...p.progress].sort((a, b) => a - b),
    );
    // Every kind of break at random places, 200 times over: in the end one whole file.
    for (let seed = 1; seed <= 200; seed++) {
      const c = chance(seed);
      const kinds = { PATCH: ['before', 'half', 'after'], HEAD: ['before', 'after'], POST: ['before', 'after'] };
      s = uploadServer({ size: 1000, breaks: (m) => (c(3) ? null : kinds[m][c(kinds[m].length)]) });
      await phone(s, { tries: 30 }).run();
      const whole = [...s.uploads.values()].filter((u) => u.complete);
      assert.equal(whole.length, 1);
      assert.deepEqual(whole[0].data, bytes);
      assert.equal(s.received, 1000); // the offset is asked for, so no byte that arrived goes again
    }
    // The last answer gets lost: complete, not sent again, and said so.
    s = uploadServer({
      size: 1000,
      breaks: (m) => (m === 'PATCH' && s.uploads.get('/up/1').data.length === 900 ? 'after' : null),
    });
    assert.deepEqual(await phone(s).run(), { accepted: false });
    assert.equal(s.received, 1000);
    // No connection for long: it gives up without 'final', and goes on from the saved address later.
    let off = false;
    let back = false;
    s = uploadServer({ size: 1000, breaks: () => (off ? 'before' : null) });
    p = phone(s, { onProgress: (n) => (off = n >= 500 && !back) });
    await assert.rejects(p.run(), (e) => !e.final);
    assert.equal(p.state.url, '/up/1');
    back = true;
    off = false;
    await p.run();
    assert.equal(s.uploads.size, 1);
    assert.equal(s.received, 1000);
    // Another file, an expired upload, and refusals.
    await phone(s, { state: { fileId: 'other', url: '/up/1' } }).run();
    assert.equal(s.uploads.size, 2);
    await phone(s, { state: { fileId: 'a', url: '/up/99' } }).run();
    assert.equal(s.uploads.size, 3);
    const refusals = [
      { status: 413, headers: {} },
      { status: 201, headers: {} },
      { status: 500, headers: { 'upload-complete': '?1' } },
    ];
    for (const answer of refusals)
      await assert.rejects(phone({ http: async () => answer }).run(), (e) => e.final === true);
    for (const offset of [undefined, 'x', '-1', '1001', '1.5']) {
      const http = async () => ({ status: 204, headers: { 'upload-offset': offset } });
      await assert.rejects(phone({ http }, { state: { fileId: 'a', url: '/up/1' } }).run(), /no usable offset/);
    }
    for (const b of bad)
      await assert.rejects(sendFile({ file: { ...file, size: b }, http: s.http }), /nothing to send/);
  },

  'background-transfers/downloads-verify-and-swap': async ({ fetchFile }) => {
    const version = (k) => Buffer.from(range(1000).map((i) => (i * k) % 256));
    const want = (d) => ({
      id: 'map',
      url: '/map',
      size: d.length,
      sha256: createHash('sha256').update(d).digest('hex'),
    });
    const run = (o, disk, more) =>
      fetchFile({
        want: want(o.data),
        meta: disk.metas.get('map') ?? null,
        disk,
        get: fileServer(o),
        wait: async () => {},
        ...more,
      });
    const v1 = version(7);
    const v2 = version(11);
    const half = (i) => i >= 500;
    let disk = fakeDisk();
    assert.deepEqual(await run({ data: v1, etag: '"1"' }, disk), { state: 'ready' });
    assert.ok(disk.files.get('map').equals(v1) && !disk.files.has('map.part'));
    // Cut every 100 bytes: each try gets further, so patience is never used up and nothing is fetched twice.
    let o = { data: v1, etag: '"1"', cut: (i) => i >= 100 };
    assert.deepEqual(await run(o, fakeDisk(), { tries: 2 }), { state: 'ready' });
    assert.deepEqual([o.sent, o.asked], [1000, 10]);
    // Another version on the server halfway: never a mixture.
    disk = fakeDisk();
    assert.deepEqual(await run({ data: v1, etag: '"1"', noRanges: true, cut: half }, disk, { tries: 1 }), {
      state: 'later',
    });
    assert.equal(disk.files.get('map.part').length, 500);
    assert.deepEqual(await run({ data: v2, etag: '"2"' }, disk), { state: 'ready' });
    assert.ok(disk.files.get('map').equals(v2));
    // A weak tag must not be used to continue.
    o = { data: v1, etag: 'W/"1"', cut: (i, x) => x.asked === 1 && i >= 500 };
    assert.deepEqual(await run(o, fakeDisk()), { state: 'ready' });
    assert.equal(o.sent, 1500);
    // One wrong byte in the part: noticed, fetched again.
    disk = fakeDisk();
    await run({ data: v1, etag: '"1"', noRanges: true, cut: half }, disk, { tries: 1 });
    disk.files.get('map.part')[3] ^= 1;
    assert.deepEqual(await run({ data: v1, etag: '"1"' }, disk), { state: 'ready' });
    assert.ok(disk.files.get('map').equals(v1));
    // A list that doesn't fit the file, and a server that always breaks: both come to an end.
    for (const wrong of [
      { ...want(v1), sha256: want(v2).sha256 },
      { ...want(v1), size: 900 },
    ]) {
      disk = fakeDisk();
      o = { data: v1, etag: '"1"' };
      assert.deepEqual(await run(o, disk, { want: wrong }), { state: 'damaged' });
      assert.ok(o.asked <= 2 && !disk.files.has('map'));
    }
    o = { data: v1, etag: '"1"', noRanges: true, cut: half };
    assert.deepEqual(await run(o, fakeDisk()), { state: 'later' });
    assert.ok(o.asked < 12);
    assert.deepEqual(await run({ data: v1 }, fakeDisk(500)), { state: 'no room' });
    const full = async () => {
      throw Object.assign(new Error('full'), { code: 'ENOSPC' });
    };
    assert.deepEqual(await run({ data: v1 }, { ...fakeDisk(), append: full }), { state: 'no room' });
    const gone = async () => ({ status: 404, headers: {} });
    assert.deepEqual(await run({ data: v1 }, fakeDisk(), { get: gone }), { state: 'refused', status: 404 });
    // A server that answers with another part than the one asked for.
    disk = fakeDisk();
    await run({ data: v1, etag: '"1"', noRanges: true, cut: half }, disk, { tries: 1 });
    const honest = fileServer({ data: v1, etag: '"1"' });
    let lies = 1;
    const other = async (url, headers) => {
      const r = await honest(url, headers);
      return r.status === 206 && lies-- > 0
        ? { ...r, headers: { ...r.headers, 'content-range': 'bytes 0-999/1000' } }
        : r;
    };
    assert.deepEqual(await run({ data: v1 }, disk, { get: other, meta: { etag: '"1"' } }), { state: 'ready' });
    assert.ok(disk.files.get('map').equals(v1));
    for (const b of bad)
      for (const k of ['size', 'sha256'])
        await assert.rejects(run({ data: v1 }, fakeDisk(), { want: { ...want(v1), [k]: b } }));
  },

  'media-playback/audio-focus-and-interruptions': ({ START, audioStep, buttonFor }) => {
    const EVENTS = [
      'play',
      'pause',
      'granted',
      'delayed',
      'refused',
      'lost',
      'lost-short',
      'duck',
      'gain',
      'noisy',
      'ended',
    ];
    const after = (...events) => events.reduce((s, e) => audioStep(s, e), START);
    const on = ['play', 'granted'];
    assert.equal(after(...on).playing, true);
    assert.equal(after('play', 'refused').playing, false);
    assert.equal(after('play', 'delayed', 'gain').playing, true);
    assert.equal(after(...on, 'lost-short', 'gain').playing, true);
    assert.equal(after(...on, 'pause', 'lost-short', 'gain').playing, false);
    assert.equal(after(...on, 'lost-short', 'pause', 'gain').playing, false);
    assert.equal(after(...on, 'lost-short', 'noisy', 'gain').playing, false);
    assert.equal(after('play', 'noisy', 'granted').playing, false);
    assert.equal(after(...on, 'lost', 'gain').playing, false);
    assert.equal(after(...on, 'duck').volume, 0.2);
    assert.equal(after(...on, 'duck', 'gain').volume, 1);
    assert.equal(audioStep(after(...on), 'duck', 'speech').playing, false);
    assert.equal(buttonFor(after(...on, 'lost-short')), 'pause');
    assert.equal(buttonFor(after(...on, 'noisy')), 'play');
    // Every state that can be reached: after pause, noisy and lost nothing but 'play' brings the sound back.
    const seen = new Map([[JSON.stringify(START), START]]);
    for (const s of seen.values())
      for (const kind of ['music', 'speech'])
        for (const e of EVENTS) {
          const n = audioStep(s, e, kind);
          seen.set(JSON.stringify(n), n);
          if (n.playing) assert.ok(n.wants && !n.why);
        }
    for (const s of seen.values())
      for (const stop of ['pause', 'noisy', 'lost']) {
        let quiet = [audioStep(s, stop)];
        for (const _ of range(3)) {
          quiet = quiet.flatMap((q) => EVENTS.filter((e) => e !== 'play').map((e) => audioStep(q, e)));
          for (const q of quiet) assert.equal(q.playing, false);
        }
      }
    for (const b of bad) assert.throws(() => audioStep(START, b));
  },

  'media-playback/lock-screen-controls-and-queue': ({ playQueue }) => {
    let t = 0;
    const saves = [];
    const items = [
      { id: 'a', title: 'A', seconds: 100 },
      { id: 'b', title: 'B', seconds: 60 },
      { id: 'l', title: 'Live', live: true },
    ];
    const make = (list) => playQueue(list, { clock: () => t, save: (s) => saves.push(s) });
    const q = make(items);
    const wait = (s) => {
      for (const _ of range(s)) {
        t += 1000;
        q.tick();
      }
    };
    assert.deepEqual(q.shows().commands, ['play', 'seek', 'next', 'previous']);
    assert.equal(q.command('pause'), false);
    q.command('play');
    wait(25);
    assert.equal(q.shows().seconds, 25);
    assert.ok(25 - saves.at(-1).seconds <= 10);
    assert.equal(saves.length, 3); // at the start and every ten seconds, not each second
    q.setRate(2);
    wait(10);
    assert.equal(q.shows().seconds, 45);
    q.command('previous');
    assert.deepEqual([q.shows().title, q.shows().seconds], ['A', 0]);
    wait(51);
    assert.equal(q.shows().title, 'B');
    q.command('previous');
    assert.equal(q.shows().title, 'A');
    q.command('next');
    q.command('next');
    assert.deepEqual(q.shows().commands, ['pause', 'previous']); // live: no seeking, nothing after it
    assert.equal(q.command('seek', 5), false);
    q.command('previous');
    assert.equal(q.command('seek', NaN), false);
    q.command('seek', 999);
    assert.equal(q.shows().seconds, 60);
    for (const b of [...bad, 0, 9]) assert.throws(() => q.setRate(b));
    // Continue after the process has gone.
    const known = new Map(items.map((i) => [i.id, i]));
    const back = (state) => {
      const n = make([]);
      return { ok: n.restore(state, known), ...n.shows() };
    };
    const saved = back({ ids: ['a', 'b'], id: 'a', seconds: 50 });
    assert.deepEqual([saved.seconds, saved.playing], [47, false]);
    assert.equal(back({ ids: ['a', 'b'], id: 'a', seconds: 99 }).seconds, 0);
    assert.equal(back({ ids: ['a', 'gone', 'b'], id: 'gone', seconds: 50 }).title, 'B');
    assert.equal(back({ ids: ['a', 'gone'], id: 'gone', seconds: 50 }).seconds, 0);
    for (const s of [...bad, {}, { ids: 'x' }, { ids: ['gone'], id: 'gone' }]) {
      assert.equal(back(s).ok, false);
      assert.deepEqual(back(s).commands, []);
    }
    assert.equal(back({ ids: ['a'], id: 'a', seconds: NaN, rate: 99 }).rate, 1);
  },

  'media-playback/picture-in-picture': ({ windowShape, videoScreen, captionTrack }) => {
    const sizes = [
      [1920, 1080],
      [2560, 1080],
      [3440, 1000],
      [1080, 1920],
      [100, 900],
      [undefined, 5],
      [NaN, 5],
      [0, 0],
    ];
    for (const [w, h] of sizes) {
      const s = windowShape(w, h);
      assert.ok(s.width / s.height <= 2.39 && s.width / s.height >= 100 / 239, `${w}x${h}`);
    }
    const play = (...events) => {
      const v = videoScreen('one');
      for (const e of events) v.on(...[e].flat());
      return v.now();
    };
    assert.equal(play('play').autoEnter, true);
    assert.equal(play('play', 'pause').autoEnter, false);
    const leave = ['play', 'leaving', 'screen-paused', 'small'];
    assert.deepEqual([play(...leave).playing, play(...leave).chrome], [true, false]);
    const full = play(...leave, 'large', 'screen-resumed');
    assert.deepEqual([full.playing, full.chrome], [true, true]);
    // Closed by the person, in either order of the two calls: silence, also after opening the app again.
    for (const end of [
      ['screen-stopped', 'large'],
      ['large', 'screen-stopped'],
    ])
      assert.equal(play(...leave, ...end, 'screen-started').playing, false);
    assert.equal(play('play', 'screen-paused', 'screen-stopped').playing, false);
    assert.equal(play('play', 'screen-paused', 'screen-stopped', 'screen-started').playing, true);
    assert.equal(play('play', 'pause', 'screen-stopped', 'screen-started').playing, false);
    const other = play(...leave, ['open', 'two']);
    assert.deepEqual([other.video, other.small, other.playing], ['two', true, true]);
    assert.throws(() => play('open'));
    assert.throws(() => videoScreen('one').on(undefined));
    const tracks = [
      { language: 'en-US' },
      { language: 'en-US', sdh: true },
      { language: 'en', forced: true },
      { language: 'de' },
    ];
    const track = (on, languages, audioLanguage, list = tracks) => captionTrack(list, { on, languages, audioLanguage });
    assert.equal(track(true, ['en-GB'], 'en'), tracks[1]);
    assert.equal(track(true, ['de', 'en'], 'en'), tracks[1]);
    assert.equal(track(true, ['de'], 'en', tracks.slice(2)), tracks[3]);
    assert.equal(track(false, ['en'], 'ja'), tracks[2]);
    assert.equal(track(false, ['en'], 'en-US'), null);
    for (const b of bad) assert.equal(track(false, ['en'], b), null);
    assert.equal(track(true, ['en-US'], 'en', [{ language: 'en-GB' }, { language: 'en-US' }]).language, 'en-US');
    // Back at full size and then left without a small window: it may go on by itself again.
    assert.equal(play(...leave, 'large', 'screen-resumed', 'screen-stopped', 'screen-started').playing, true);
    assert.equal(play('play', 'screen-stopped', 'pause', 'screen-started').playing, false);
    assert.equal(play(...leave).small, true);
    assert.equal(full.small, false);
  },

  'notification-actions/act-once-from-a-notification': async ({ notificationActions }) => {
    const lab = (send, more = {}) => {
      const rows = new Map();
      const me = { account: 'dana', rows, views: [], sent: [], t: 1000 };
      me.actions = notificationActions({
        store: {
          get: async (id) => rows.get(id),
          add: async (id, r) => !rows.has(id) && !!rows.set(id, r),
          put: async (id, r) => void rows.set(id, r),
          account: async () => me.account,
          ...more.store,
        },
        send: async (r) => {
          await send?.(r);
          me.sent.push(r);
        },
        show: async (v) => {
          await more.show?.(v);
          me.views.push(v);
        },
        now: () => me.t,
      });
      return me;
    };
    const press = { id: 'p1', name: 'reply', account: 'dana', target: 'chat-1', version: 3, madeAt: 0, text: ' Yes ' };
    let l = lab();
    assert.equal(await l.actions.press(press), 'sent');
    assert.deepEqual(l.sent, [{ id: 'p1', name: 'reply', account: 'dana', target: 'chat-1', version: 3, text: 'Yes' }]);
    for (const _ of range(4)) assert.equal(await l.actions.press(press), 'sent');
    assert.equal(l.sent.length, 1);
    l = lab();
    await Promise.all(range(5).map(() => l.actions.press(press))); // all at the same moment
    assert.equal(l.sent.length, 1);
    assert.ok(l.views.length >= 5); // each press got its answer on the notification
    let off = true;
    l = lab(async () => {
      if (off) throw new Error('no connection');
    });
    assert.equal(await l.actions.press(press), 'waiting');
    assert.equal(l.rows.get('p1').text, 'Yes');
    off = false;
    l.account = 'sam';
    assert.equal(await l.actions.again('p1'), 'waiting');
    l.account = 'dana';
    assert.equal(await l.actions.again('p1'), 'sent');
    assert.equal(await l.actions.again('p1'), 'sent');
    assert.equal(l.sent.length, 1);
    l = lab(async () => {
      throw Object.assign(new Error('gone'), { final: true });
    });
    assert.equal(await l.actions.press(press), 'failed');
    assert.deepEqual(l.views.at(-1), { target: 'chat-1', state: 'failed', text: 'Yes' });
    l = lab();
    for (const who of ['sam', undefined]) {
      l.account = who;
      assert.equal(await l.actions.press(press), 'other account');
    }
    l.account = 'dana';
    assert.equal(await l.actions.press({ ...press, text: '  ' }), 'empty');
    l.t = 8 * 86_400_000;
    assert.equal(await l.actions.press(press), 'old');
    assert.equal(await l.actions.press({ ...press, id: 'p2', madeAt: l.t - 5000 }), 'sent');
    assert.equal(l.sent.pop().id, 'p2');
    for (const k of ['id', 'name', 'account', 'target', 'madeAt'])
      for (const b of bad) assert.equal(await l.actions.press({ ...press, id: 'x', [k]: b }), 'ignored');
    assert.equal(await l.actions.press({ ...press, id: 'y', name: 'delete' }), 'ignored');
    assert.equal(await l.actions.again('nothing'), 'ignored');
    assert.equal(l.sent.length, 0);
    const broken = () => {
      throw new Error('broken');
    };
    // The notification can't be drawn, at the end or at all: sent stays sent, and failed stays failed.
    const only = (state) => (v) => v.state === state && broken();
    for (const show of [only('sent'), only('waiting'), broken]) {
      l = lab(null, { show });
      assert.equal(await l.actions.press(press), 'sent');
      assert.equal(l.rows.get('p1').state, 'sent');
      assert.equal(await l.actions.again('p1'), 'sent');
      assert.equal(await l.actions.press(press), 'sent');
      assert.equal(l.sent.length, 1);
    }
    const final = () => {
      throw Object.assign(new Error('gone'), { final: true });
    };
    l = lab(final, { show: broken });
    assert.equal(await l.actions.press(press), 'failed');
    assert.equal(l.rows.get('p1').state, 'failed');
    // Sent, but the disk refuses to note it: not sent again by this process.
    l = lab(null, { store: { put: async () => broken() } });
    assert.equal(await l.actions.press(press), 'sent');
    assert.equal(l.rows.get('p1').state, 'waiting');
    assert.equal(await l.actions.again('p1'), 'sent');
    assert.equal(l.sent.length, 1);
    // It can't be written down at all: then it isn't sent either.
    l = lab(null, { store: { add: async () => broken() } });
    await assert.rejects(l.actions.press(press));
    assert.equal(l.sent.length, 0);
    // The queue of the app comes by while the first attempt is still under way.
    let go;
    l = lab(() => new Promise((r) => (go = r)));
    const first = l.actions.press(press);
    while (!go) await new Promise((r) => setImmediate(r));
    const second = l.actions.again('p1');
    go();
    assert.deepEqual([await first, await second, l.sent.length], ['sent', 'sent', 1]);
    // Stored words are shown only to their own account, on their own conversation.
    off = true;
    l = lab(async () => off && broken());
    await l.actions.press(press);
    l.views.length = 0;
    assert.equal(await l.actions.press({ ...press, target: 'chat-2' }), 'ignored');
    l.account = 'sam';
    assert.equal(await l.actions.press(press), 'other account');
    assert.equal(await l.actions.press({ ...press, account: 'sam' }), 'ignored');
    assert.equal(l.views.length, 3);
    for (const v of l.views) assert.equal(v.text, null);
    l.account = 'dana';
    assert.equal(await l.actions.press(press), 'waiting');
    assert.deepEqual(l.views.at(-1), { target: 'chat-1', state: 'waiting', text: 'Yes' });
    // Somebody else signs in while it is being sent: it is noted, and the words are not shown.
    l = lab(async () => void (l.account = 'sam'));
    assert.equal(await l.actions.press(press), 'sent');
    assert.deepEqual(l.views.at(-1), { target: 'chat-1', state: 'other account', text: null });
    // Made in the future: the clock was set back.
    l = lab();
    assert.equal(await l.actions.press({ ...press, madeAt: 5000 }), 'old');
    assert.equal(l.sent.length, 0);
  },

  'notification-actions/group-update-and-clear': ({ trayPlan, calmProgress }) => {
    const w = (id, version, more) => ({ id, version, group: 'chats', news: true, ...more });
    const none = { items: new Map(), counts: new Map() };
    const { steps, next } = trayPlan(none, [w('a', 1), w('b', 1)]);
    assert.deepEqual(
      steps.map((s) => s.do),
      ['post', 'post', 'summary'],
    );
    assert.deepEqual(trayPlan(next, [w('a', 1), w('b', 1), w('a', 1)]).steps, []);
    const gone = [
      { do: 'cancel', id: 'a' },
      { do: 'cancel summary', group: 'chats' },
    ];
    assert.deepEqual(trayPlan(next, [w('b', 1)]).steps, gone);
    assert.deepEqual(trayPlan(next, [w('a', 0), w('b', 1)]).steps, []); // a late push
    assert.equal(trayPlan(next, [w('a', 2, { news: false }), w('b', 1)]).steps[0].sound, false);
    const swiped = { ...next, items: new Map(next.items).set('a', { ...next.items.get('a'), dismissed: true }) };
    const calm = trayPlan(swiped, [w('a', 2, { news: false }), w('b', 1)]);
    assert.deepEqual(calm.steps, [{ do: 'cancel summary', group: 'chats' }]);
    assert.equal(trayPlan(calm.next, [w('a', 3), w('b', 1)]).steps[0].id, 'a');
    assert.deepEqual(trayPlan(none, [w('a', undefined), w('', 1), null, w('c', NaN)]).steps, []);
    // At random: a tray that follows the steps always shows what is wanted, minus what was swiped away.
    const c = chance(3);
    let shown = none;
    const tray = new Set();
    const sums = new Map();
    for (const n of range(3000)) {
      const list = range(6)
        .filter(() => c(2))
        .map((i) => {
          const same = !c(3) && shown.items.get(`n${i}`)?.version;
          return w(`n${i}`, same || n + 1, { group: `g${(i + (c(9) ? 0 : 1)) % 2}`, news: !!c(2) });
        });
      const p = trayPlan(shown, list);
      for (const s of p.steps) {
        if (s.do === 'post') tray.add(s.id);
        if (s.do === 'cancel') assert.ok(tray.delete(s.id));
        if (s.do === 'summary') sums.set(s.group, s.count);
        if (s.do === 'cancel summary') assert.ok(sums.delete(s.group));
      }
      shown = p.next;
      const visible = [...shown.items].filter(([, s]) => !s.dismissed);
      assert.deepEqual([...tray].sort(), visible.map(([id]) => id).sort());
      for (const g of ['g0', 'g1']) {
        const count = visible.filter(([, s]) => s.group === g).length;
        assert.equal(sums.get(g) ?? 0, count >= 2 ? count : 0);
      }
      assert.deepEqual([...shown.items.keys()].sort(), list.map((l) => l.id).sort());
      if (!c(5) && visible.length) {
        const [id, row] = visible[0];
        shown.items.set(id, { ...row, dismissed: true });
        tray.delete(id);
      }
    }
    let t = 0;
    const posts = [];
    const report = calmProgress((p) => posts.push(p), { now: () => t });
    for (; t <= 3000; t += 10) report((t / 3000) * 100);
    assert.ok(posts.length <= 5);
    assert.equal(posts.at(-1), 100);
    assert.equal(report(100), false);
    for (const b of bad) assert.equal(report(b), false);
  },

  'deep-link-recovery/resume-after-sign-in-and-update': async ({ pendingLink }) => {
    let t = 0;
    let file = null;
    const disk = {
      read: async () => file && JSON.parse(file),
      write: async (v) => void (file = v && JSON.stringify(v)),
    };
    const link = () => pendingLink({ disk, now: () => t }); // a new one each time: the process has ended
    const app = { version: 50, account: 'work', firstRunDone: true };
    const next = (more) => link().next({ ...app, ...more });
    assert.equal(await link().ask({ route: 'item', id: 'a-1', forAccount: 'work' }), true);
    assert.deepEqual(await next({ account: null }), { do: 'sign in', hint: 'work' });
    assert.deepEqual(await next({ account: 'home' }), { do: 'switch account', to: 'work' });
    assert.deepEqual(await next({ firstRunDone: false }), { do: 'first run' });
    assert.deepEqual(await next(), { do: 'open', route: 'item', id: 'a-1', back: ['home', 'items'] });
    assert.deepEqual(await next(), { do: 'nothing' });
    await link().ask({ route: 'board', id: 'b' });
    assert.deepEqual(await next({ version: 41 }), { do: 'update', to: 42 });
    assert.equal((await next({ version: 42 })).do, 'open');
    await link().ask({ route: 'invite', id: 'i', forAccount: 'other' });
    assert.equal((await next({ firstRunDone: false })).do, 'open');
    await link().ask({ route: 'help' });
    assert.equal((await next({ account: null })).do, 'open');
    await link().ask({ route: 'item', id: 'old' });
    await link().ask({ route: 'item', id: 'new' });
    assert.equal((await next()).id, 'new');
    t = 30 * 3_600_000;
    await link().ask({ route: 'item', id: 'today' });
    t += 5 * 3_600_000;
    assert.equal((await next()).id, 'today');
    t = 0;
    await link().ask({ route: 'item', id: 'late' });
    t = 24 * 3_600_000 + 1;
    assert.equal((await next()).do, 'nothing');
    await link().ask({ route: 'item', id: 'clock' });
    t = 5; // the clock was set back
    assert.equal((await next()).do, 'nothing');
    const unknown = [
      { route: 'toString' },
      { route: 'admin' },
      {},
      { route: 'item', id: '../x' },
      { route: 'item', id: 'a'.repeat(65) },
    ];
    for (const u of unknown) assert.equal(await link().ask(u), false);
    await link().ask({ route: 'item', id: 'x' });
    for (const b of bad) assert.notEqual((await next({ version: b })).do, 'open');
    await link().forget();
    assert.equal((await next()).do, 'nothing');
  },

  'deep-link-recovery/check-the-domain-files': ({ checkAssetLinks, matches, checkAppleFile }) => {
    const hex = (n) => (n % 256).toString(16).toUpperCase().padStart(2, '0');
    const print = (k) =>
      range(32)
        .map((i) => hex(i * k))
        .join(':');
    const want = { pkg: 'com.example.demo', fingerprints: [print(3)] };
    const target = { namespace: 'android_app', package_name: want.pkg, sha256_cert_fingerprints: [print(3)] };
    const good = [{ relation: ['delegate_permission/common.handle_all_urls'], target }];
    const r = (body, more) => ({
      status: 200,
      redirected: false,
      type: 'application/json; charset=utf-8',
      body: typeof body === 'string' ? body : JSON.stringify(body),
      ...more,
    });
    const first = (...a) => checkAssetLinks(r(...a), want)[0];
    assert.deepEqual(checkAssetLinks(r(good), want), []);
    assert.match(checkAssetLinks(r(good), { ...want, fingerprints: [print(5)] })[0], /missing/);
    assert.match(first(JSON.stringify(good).replace(print(3), print(3).toLowerCase())), /bad fingerprint/);
    assert.match(first('<html>'), /not JSON/);
    assert.match(first(good, { redirected: true }), /redirects/);
    assert.match(first(good, { type: 'text/plain' }), /content type/);
    assert.match(first(good, { status: 403 }), /403/);
    assert.match(first({}), /list/);
    for (const b of [undefined, null]) {
      assert.ok(checkAssetLinks(b, want).length);
      assert.ok(checkAssetLinks(r(good), { ...want, fingerprints: b }).length);
      assert.ok(checkAssetLinks(r(good), { ...want, pkg: b }).length);
      assert.ok(checkAppleFile(b, { appId: 'A', want: {} }).length);
    }
    const at = (p) => `https://example.com${p}`;
    assert.equal(matches({ '/': '/items/*' }, at('/items/4')), true);
    assert.equal(matches({ '/': '/items/?' }, at('/items/42')), false);
    assert.equal(matches({ '/': '/a.b' }, at('/axb')), false);
    assert.equal(matches({ '/': '/A', caseSensitive: false }, at('/a')), true);
    assert.equal(matches({ '/': '*', '?': { id: '??' } }, at('/x?id=42')), true);
    assert.equal(matches({ '/': '*', '?': { id: '??' } }, at('/x')), false);
    assert.equal(matches({ '#': 'no_app' }, at('/x#no_app')), true);
    const appId = 'TEAM1.com.example.demo';
    const file = (components, id = appId) => r({ applinks: { details: [{ appIDs: [id], components }] } });
    const ask = { appId, want: { [at('/items/1')]: true, [at('/items/print/1')]: false, [at('/help')]: false } };
    const rule = { '/': '/items/*' };
    const not = { '/': '/items/print/*', exclude: true };
    assert.deepEqual(checkAppleFile(file([not, rule]), ask), []);
    assert.match(checkAppleFile(file([rule, not]), ask)[0], /print\/1: opens the app/); // the exception comes too late
    assert.match(checkAppleFile(file([rule], 'TEAM2.x'), ask)[0], /nothing for/);
    assert.match(checkAppleFile(file(undefined), ask)[0], /no components/);
  },

  'offline-sync-ui/say-what-is-saved': ({ syncSentence, ago, calm, worthSaying }) => {
    const H = 3_600_000;
    const f = {
      waiting: 0,
      refused: 0,
      sending: false,
      lastAnswer: 100 * H,
      lastTry: 100 * H,
      signedIn: true,
      now: 100 * H + 1000,
    };
    const s = (more) => syncSentence({ ...f, ...more });
    assert.deepEqual(s(), { level: 'quiet', text: 'All changes saved', action: null });
    assert.equal(s({ refused: 1, waiting: 19 }).text, '1 change could not be saved to your account');
    assert.equal(s({ waiting: 2, signedIn: false }).action, 'sign in');
    const silent = { waiting: 2, lastTry: 100 * H + 500 };
    assert.equal(s(silent).text, 'Saved on this phone. 2 changes will be sent later');
    assert.equal(s({ ...silent, sending: true }).text, 'Saving');
    assert.match(s({ ...silent, lastAnswer: null }).text, /will be sent later/);
    assert.equal(s({ waiting: 2, lastTry: 99 * H }).text, 'Saving');
    assert.equal(s({ lastAnswer: null }).action, 'retry');
    assert.equal(s({ lastTry: 103 * H, now: 103 * H }).text, 'Last updated 3 hours ago');
    for (const k of ['waiting', 'refused', 'now', 'lastAnswer'])
      for (const b of bad) assert.notEqual(s({ [k]: b }).text, 'All changes saved');
    // The clock was set back: the last contact lies in the future.
    const turned = { now: 99 * H };
    for (const facts of [
      turned,
      { ...turned, lastAnswer: 98 * H },
      { ...turned, lastTry: 98 * H },
      { ...turned, lastTry: null },
    ])
      assert.deepEqual(s(facts), { level: 'info', text: 'Not sure how old this is', action: 'retry' });
    assert.equal(s({ now: 100 * H }).text, 'All changes saved'); // the same moment is fine
    assert.equal(s({ ...turned, lastAnswer: 98.5 * H, lastTry: 98.5 * H }).text, 'All changes saved'); // answered again
    assert.match(s({ ...turned, waiting: 2 }).text, /will be sent later/);
    assert.equal(s({ ...turned, waiting: 2, sending: true }).text, 'Saving');
    assert.match(s({ ...turned, refused: 1 }).text, /could not be saved/);
    const times = [0, 60_000, 26 * H, -5, NaN].map(ago);
    assert.deepEqual(times, ['just now', '1 minute ago', '1 day ago', 'at an unknown time', 'at an unknown time']);
    // Ten changes of the network within ten seconds.
    let t = 0;
    const show = calm({ now: () => t });
    const texts = [];
    const step = (facts) => {
      texts.push(show(s(facts)).text);
      t += 1000;
    };
    for (const i of range(10)) step(i % 2 ? silent : { waiting: 2 });
    assert.equal(new Set(texts).size, 1);
    for (const _ of range(3)) step(silent);
    assert.match(texts.at(-1), /^Saved on this phone/);
    assert.equal(show(s({ refused: 1 })).level, 'act'); // at once
    let said = 0;
    let before = null;
    for (const n of range(20)) {
      const now = s({ ...silent, waiting: 20 - n });
      if (worthSaying(before, now)) said++;
      before = now;
    }
    assert.equal(said, 1);
  },

  'offline-sync-ui/conflict-and-stuck-queue': async ({ mergeFields, drain }) => {
    const base = { title: 'A', done: false, labels: ['x', 'y'] };
    const mine = { ...base, title: 'B' };
    const easy = mergeFields(base, mine, { ...base, done: true });
    assert.deepEqual(easy, { deleted: false, merged: { ...mine, done: true }, ask: [] });
    const both = mergeFields(base, mine, { ...base, title: 'C' });
    assert.deepEqual([both.ask, both.merged.title], [['title'], 'C']);
    assert.deepEqual(mergeFields(base, mine, { ...mine }).ask, []);
    const labels = (list) => ({ ...base, labels: list });
    const sets = mergeFields(base, labels(['x', 'z']), labels(['x', 'y', 'w']), { lists: ['labels'] });
    assert.deepEqual(sets.merged.labels, ['x', 'w', 'z']);
    assert.deepEqual(mergeFields(base, mine, null), { deleted: true, ask: ['title'] });
    assert.deepEqual(mergeFields(base, base, null).ask, []);
    assert.equal(mergeFields(base, { title: 'A', labels: base.labels }, base).merged.done, undefined);
    for (const a of [
      [undefined, {}, {}],
      [{}, undefined, {}],
      [{}, {}, undefined],
    ])
      assert.throws(() => mergeFields(...a));

    const now = () => 0;
    const sent = [];
    const many = range(21).map((i) => ({ id: `c${i}`, thing: `t${i}` }));
    let left = await drain(many, async (c) => (c.id === 'c0' ? 'refused' : (sent.push(c.id), 'ok')), { now });
    assert.equal(sent.length, 20);
    assert.deepEqual(
      left.map((c) => [c.id, c.state]),
      [['c0', 'aside']],
    );
    const chain = [
      { id: 'a', thing: 'list' },
      { id: 'b', thing: 'item', after: 'a' },
      { id: 'c', thing: 'item' },
      { id: 'd', thing: 'list' },
      { id: 'e', thing: 'free' },
    ];
    const order = [];
    left = await drain(chain, async (c) => (order.push(c.id), c.id === 'a' ? 'refused' : 'ok'), { now });
    assert.deepEqual(order, ['a', 'e']);
    assert.deepEqual(
      left.map((c) => c.state),
      ['aside', 'aside', undefined, undefined],
    );
    for (const answer of ['no connection', 'sign in']) {
      let row = chain;
      let calls = 0;
      for (const _ of range(100)) row = await drain(row, async () => (calls++, answer), { now });
      assert.deepEqual(row, chain);
      assert.equal(calls, 100); // one try each time, not five
    }
    let t = 0;
    let row = [{ id: 'a', thing: 'x' }];
    let calls = 0;
    for (; t < 1e8 && row[0].state !== 'aside'; t += 1000)
      row = await drain(row, async () => (calls++, 'later'), { now: () => t });
    assert.deepEqual([calls, row[0].why], [8, 'failed too often']);
    const due = (n) => drain([{ id: 'a', thing: 'x', due: n }], async () => 'ok', { now: () => 1000 });
    assert.equal((await due(2000)).length, 1);
    assert.equal((await due(1e12)).length, 0); // the clock was set back: not held for years
    const pair = [
      { id: 'a', thing: 'x' },
      { id: 'b', thing: 'x' },
    ];
    left = await drain(pair, async () => 'conflict', { now });
    assert.deepEqual(
      left.map((c) => c.state),
      ['conflict', undefined],
    );
    assert.equal((await drain(pair, async () => undefined, { now })).length, 2); // an unknown answer keeps it
  },

  'offline-sync-ui/deletes-and-first-download': async ({ localCopy, syncOnce }) => {
    const ids = (list) => list.map((r) => r.id).sort();
    const same = (s, copy) => assert.deepEqual(ids(copy.view()), ids(s.alive()));
    const save = async () => {};
    // Stopped at each step, over and over: complete in the end, and no page more than twice.
    for (const when of ['before saving', 'after saving']) {
      const s = rowServer(10);
      let disk;
      let done = false;
      for (let runs = 0; !done; runs++) {
        assert.ok(runs < 50);
        const keep = async (v) => {
          if (when === 'before saving' && runs % 2 === 0) throw new Error('killed');
          disk = v;
          if (!v.full.loaded) throw new Error('killed');
        };
        try {
          await syncOnce(localCopy(disk && structuredClone(disk)), { ...s, save: keep });
          done = true;
        } catch (e) {
          assert.equal(e.message, 'killed');
        }
      }
      same(s, localCopy(disk));
      for (const c of s.calls) assert.ok(s.calls.filter((x) => x === c).length <= 2);
    }
    // Deleted, changed and added in the middle of the first copy.
    const s = rowServer(10);
    let n = 0;
    s.during = () => {
      if (++n !== 2) return;
      for (const [id, d] of [
        ['i0', null],
        ['i9', null],
        ['i1', { n: 'new' }],
        ['a', { n: 1 }],
      ])
        s.set(id, d);
    };
    let copy = localCopy();
    await syncOnce(copy, { ...s, save });
    same(s, copy);
    assert.equal(copy.view().find((r) => r.id === 'i1').n, 'new');
    // Months in a drawer: the cursor is too old. The old rows stay in view until the new copy is complete.
    s.during = () => assert.ok(copy.view().length >= 9);
    s.set('i5', null);
    s.set('z', { n: 1 });
    s.oldest = s.log.length;
    await syncOnce(copy, {
      ...s,
      fetchChanges: async (c) => {
        if (parseInt(c) < s.oldest) throw Object.assign(new Error('old'), { gone: true });
        return s.fetchChanges(c);
      },
      save,
    });
    same(s, copy);
    // Error pages remove nothing.
    const before = copy.view().length;
    copy.startOver();
    const errors = [
      undefined,
      null,
      {},
      '<html>',
      { items: [] },
      { items: [{}], next: null, cursor: 'x' },
      { items: [], next: null },
    ];
    for (const page of errors) assert.throws(() => copy.fullPage(page));
    assert.equal(copy.view().length, before);
    assert.throws(() => copy.changes({ items: [], more: false, cursor: 'x' }), /finish/);
    assert.throws(() => copy.confirm({ total: 0, cursor: 'x' }), /finish/);
    const old = async () => {
      throw Object.assign(new Error('old'), { gone: true });
    };
    s.during = null;
    await assert.rejects(syncOnce(localCopy(), { ...s, fetchChanges: old, save }), /too old/);
    // Waiting changes lie on top and leave the server's rows alone.
    copy = localCopy();
    const rows = [
      { id: 'a', version: 1, data: { n: 1, t: 'x' } },
      { id: 'b', version: 1, data: {} },
    ];
    copy.fullPage({ items: rows, next: null, cursor: 'x' });
    assert.equal(copy.confirm({ total: 2, cursor: 'x' }), 'done');
    const waiting = [
      { id: 'a', kind: 'put', data: { n: 2 } },
      { id: 'b', kind: 'delete' },
      { id: 'c', kind: 'put', data: { n: 3 } },
    ];
    assert.deepEqual(copy.view(waiting), [
      { id: 'a', n: 2, t: 'x', waiting: true },
      { id: 'c', n: 3, waiting: true },
    ]);
    assert.equal(copy.view().length, 2);
    copy.changes({ items: [{ id: 'a', version: 0, data: { n: 'late' } }], more: false, cursor: 'y' });
    assert.equal(copy.view()[0].n, 1);

    // An answer that looks like an empty page but is an error: nothing goes, nothing moves on.
    const keep = { id: 'a', version: 1, data: { title: 'keep' } };
    const kept = () => {
      const c = localCopy();
      c.fullPage({ items: [keep], cursor: 'c1', next: null });
      assert.equal(c.confirm({ total: 1, cursor: 'c1' }), 'done');
      return c;
    };
    const refuses = (c, act) => {
      const was = JSON.stringify(c.state());
      assert.throws(act);
      assert.equal(JSON.stringify(c.state()), was);
      assert.deepEqual(ids(c.view()), ['a']);
    };
    const extras = [{ error: 'service failed' }, { error: null }, { status: 500 }, { message: 'try later' }];
    copy = kept();
    for (const x of extras) refuses(copy, () => copy.changes({ items: [], cursor: 'c2', more: false, ...x }));
    const broken = [
      { id: 'a', version: 2 },
      { id: 'a', version: 2, data: null },
      { id: 'a', data: {} },
      { id: '', version: 2, data: {} },
    ];
    for (const r of broken) refuses(copy, () => copy.changes({ items: [r], cursor: 'c2', more: false }));
    // Only a literal true deletes. Any other flag refuses the whole page, also when good rows stand around it.
    const live = (deleted, id = 'a') => ({ id, version: 2, deleted, data: { x: 3 } });
    const odd = ['false', 'true', '', 0, 1, null, NaN, {}, []];
    const around = (r) => [
      [r],
      [live(false, 'b'), r],
      [r, live(true, 'b')],
      [{ id: 'b', version: 1, data: {} }, r, live(true)],
    ];
    const pages = odd.flatMap((d) => [...around(live(d)), ...around({ id: 'a', version: 2, deleted: d })]);
    for (const items of pages) {
      refuses(copy, () => copy.changes({ items, cursor: 'c2', more: false }));
      const full = kept();
      full.startOver();
      refuses(full, () => full.fullPage({ items, cursor: 'c2', next: null }));
      refuses(full, () => full.fullPage({ items, cursor: 'c2', next: 'p2' }));
    }
    for (const [row, left] of [
      [live(false), [{ id: 'a', x: 3 }]],
      [{ id: 'a', version: 2, data: { x: 3 } }, [{ id: 'a', x: 3 }]],
      [live(true), []],
      [{ id: 'a', version: 2, deleted: true }, []],
    ]) {
      const delta = kept();
      delta.changes({ items: [row], cursor: 'c2', more: false });
      assert.deepEqual([delta.view(), delta.state().cursor], [left, 'c2']);
      const full = kept();
      full.startOver();
      full.fullPage({ items: [row], cursor: 'c2', next: null });
      assert.equal(full.confirm({ total: left.length, cursor: 'c2' }), 'done');
      assert.deepEqual(full.view(), left);
    }
    for (const more of [...bad, 'false']) refuses(copy, () => copy.changes({ items: [], cursor: 'c2', more }));
    refuses(copy, () => copy.changes({ items: [], cursor: 'c1', more: true })); // would ask the same for ever
    copy.startOver();
    for (const x of extras) refuses(copy, () => copy.fullPage({ items: [], cursor: 'c2', next: null, ...x }));
    for (const next of [undefined, '', 0]) refuses(copy, () => copy.fullPage({ items: [], cursor: 'c2', next }));
    for (const c of [...bad, '', 5]) refuses(copy, () => copy.fullPage({ items: [], cursor: c, next: null }));
    // An empty copy without any sign of an error: the row stays until the count, asked for separately, says 0.
    copy.fullPage({ items: [], cursor: 'c2', next: null });
    assert.deepEqual(ids(copy.view()), ['a']);
    for (const total of [...bad, -1, 0.5, '0']) refuses(copy, () => copy.confirm({ total, cursor: 'c2' }));
    for (const c of [undefined, null, {}, { total: 0 }, { total: 0, cursor: 'c2', error: 'x' }])
      refuses(copy, () => copy.confirm(c));
    assert.equal(copy.confirm({ total: 1, cursor: 'c2' }), 'differs');
    assert.equal(copy.confirm({ total: 0, cursor: 'c3' }), 'moved');
    assert.deepEqual(ids(copy.view()), ['a']);
    assert.equal(copy.confirm({ total: 0, cursor: 'c2' }), 'done');
    assert.deepEqual(copy.view(), []);

    // The whole run: a server that leaves rows out keeps failing without a loss; once it is well, all is right.
    const shop = rowServer(10);
    copy = localCopy();
    await syncOnce(copy, { ...shop, save });
    shop.oldest = 11;
    shop.set('i3', null);
    const partial = async (token) => {
      const page = await shop.fetchFull(token);
      return { ...page, items: page.items.filter((r) => r.id !== 'i7') };
    };
    const empty = async () => ({ items: [], next: null, cursor: `${shop.log.length}c` });
    for (const fetchFull of [partial, empty])
      for (const _ of range(2)) {
        await assert.rejects(syncOnce(copy, { ...shop, fetchFull, save }), /nothing was removed/);
        assert.equal(copy.view().length, 10);
      }
    await syncOnce(copy, { ...shop, save });
    same(shop, copy);
    assert.equal(copy.view().length, 9);
    for (const i of range(7)) shop.set(`more${i}`, { n: i }); // several pages of changes in one go
    await syncOnce(copy, { ...shop, save });
    same(shop, copy);
    // Changes between the last page and the count: asked again, and right in the end.
    copy.startOver();
    let late = 2;
    const busy = async () => {
      if (late-- > 0) shop.set(`late${late}`, { n: 1 });
      return shop.fetchCount();
    };
    await syncOnce(copy, { ...shop, fetchCount: busy, save });
    same(shop, copy);
    copy.startOver();
    late = 1000;
    await assert.rejects(syncOnce(copy, { ...shop, fetchCount: busy, save }), /try later/);
    assert.ok(copy.view().length >= 18);
    // An account that was really emptied.
    for (const r of shop.alive()) shop.set(r.id, null);
    copy.startOver();
    await syncOnce(copy, { ...shop, save });
    assert.deepEqual(copy.view(), []);
  },
};

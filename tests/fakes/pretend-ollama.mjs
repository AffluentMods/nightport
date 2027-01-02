// A pretend maker of a pretend Ollama, on this computer only: the page of releases it downloads from, with redirects
// and ranges like the real one, and the server that "runs" once the program was started. Nothing real is fetched or run.
import { execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';

const sha = (b) => createHash('sha256').update(b).digest('hex');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const listen = (server) =>
  new Promise((resolve, reject) =>
    server.once('error', reject).listen(0, '127.0.0.1', () => resolve(server.address().port)),
  );

/** An archive as the maker's: one program, and a file beside it. `signer` stands in it for the tests' own check. */
export function pretendProgram(name, { signer = 'Ollama Inc.', filler = 400_000 } = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), 'pretend-ollama-'));
  const out = `${dir}-${name}`;
  try {
    const exe = name.includes('windows') ? 'ollama.exe' : 'ollama';
    writeFileSync(path.join(dir, exe), Buffer.concat([Buffer.from(`MZ signed by ${signer}\n`), randomBytes(filler)]));
    mkdirSync(path.join(dir, 'lib'));
    writeFileSync(path.join(dir, 'lib', 'readme.txt'), 'pretend');
    const tar = process.platform === 'win32' ? path.join(process.env.SystemRoot, 'System32', 'tar.exe') : 'tar';
    execFileSync(tar, ['-a', '-cf', out, '-C', dir, exe, 'lib']);
    return readFileSync(out);
  } finally {
    rmSync(dir, { recursive: true, force: true });
    rmSync(out, { force: true });
  }
}

/**
 * `faults` can be changed while it runs. Once each: cutAfter (bytes of the program), cutPull, pullError (unless
 * `always`). For as long as they are set: slow (ms per step), noTag, redirectTo, checksum, notOllama.
 */
export async function pretendOllama({
  name = 'ollama-windows-amd64.zip',
  program = pretendProgram(name),
  version = 'v1.2.3',
  layers = [600_000, 200_000],
  /** How much of a model arrives at a time: nothing is really sent. */
  step = 50_000,
} = {}) {
  const faults = {};
  const seen = { ranges: [], served: 0, pulls: 0, deleted: [], starts: 0 };
  const models = new Set();
  let files = program;
  let latest = version;

  const maker = http.createServer(async (req, res) => {
    const { pathname } = new URL(req.url, 'http://x');
    const go = (to) => res.writeHead(302, { location: to }).end();
    // For an app that runs on its own: what starting and stopping the program does.
    if (pathname === '/start' || pathname === '/stop') {
      self[pathname.slice(1)]();
      return res.end();
    }
    if (pathname.startsWith('/releases/latest/download/'))
      return go(`/releases/download/${latest}/${path.basename(pathname)}`);
    if (pathname.endsWith('/sha256sum.txt')) return res.end(`${faults.checksum ?? sha(files)}  ./${name}\n`);
    if (pathname.startsWith('/releases/download/')) return go(faults.redirectTo ?? `/cdn/${name}`);
    if (pathname !== `/cdn/${name}`) return res.writeHead(404).end();
    const tag = `"${sha(files).slice(0, 16)}"`;
    const range = /^bytes=(\d+)-$/.exec(req.headers.range ?? '');
    const from = range && req.headers['if-range'] === tag ? Number(range[1]) : 0;
    seen.ranges.push(from);
    if (from >= files.length) return res.writeHead(416, { 'content-range': `bytes */${files.length}` }).end();
    res.writeHead(from ? 206 : 200, {
      'content-length': files.length - from,
      ...(faults.noTag ? {} : { etag: tag }),
      ...(from ? { 'content-range': `bytes ${from}-${files.length - 1}/${files.length}` } : {}),
    });
    for (let at = from; at < files.length && !res.destroyed; at += 32_768) {
      const piece = files.subarray(at, at + 32_768);
      if (faults.cutAfter !== undefined && at + piece.length > faults.cutAfter) {
        delete faults.cutAfter;
        await sleep(20);
        return res.destroy();
      }
      seen.served += piece.length;
      res.write(piece);
      if (faults.slow) await sleep(faults.slow);
    }
    res.end();
  });
  const makerPort = await listen(maker);

  const got = new Map();
  const answer = async (req, res) => {
    let body = '';
    for await (const c of req) body += c;
    const json = (o, status = 200) =>
      res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(o));
    if (req.url === '/api/version') return faults.notOllama ? res.end('hello') : json({ version: latest.slice(1) });
    if (req.url === '/api/tags') return json({ models: [...models].map((m) => ({ name: m })) });
    if (req.url === '/api/delete') {
      const { model } = JSON.parse(body);
      seen.deleted.push(model);
      for (const i of layers.keys()) got.delete(`sha256:${sha(`${model}${i}`)}`);
      return models.delete(model) ? res.end() : json({ error: 'not found' }, 404);
    }
    if (req.url === '/api/chat') {
      seen.chats = (seen.chats ?? 0) + 1;
      return setTimeout(
        () => json({ message: { role: 'assistant', content: 'Hello' }, done: true }),
        faults.sleepy ?? 0,
      );
    }
    if (req.url !== '/api/pull') return res.writeHead(404).end();
    seen.pulls++;
    const { model } = JSON.parse(body);
    const say = (o) => res.write(`${JSON.stringify(o)}\n`);
    say({ status: 'pulling manifest' });
    if (faults.pullError) {
      say({ error: faults.pullError });
      if (!faults.always) delete faults.pullError;
      return res.end();
    }
    for (const [i, total] of layers.entries()) {
      const digest = `sha256:${sha(`${model}${i}`)}`;
      const line = (completed) => say({ status: `pulling ${digest.slice(7, 19)}`, digest, total, completed });
      for (let at = got.get(digest) ?? 0; at < total && !res.destroyed; ) {
        at = Math.min(total, at + step);
        got.set(digest, at);
        line(at);
        await sleep(faults.slow || 1);
        if (faults.cutPull) {
          delete faults.cutPull;
          return res.destroy();
        }
      }
      if (res.destroyed) return;
      line(total);
    }
    say({ status: 'verifying sha256 digest' });
    models.add(model);
    say({ status: 'success' });
    res.end();
  };
  // A port that is free now, for a server that starts later.
  const probe = http.createServer();
  const ollamaPort = await listen(probe);
  await new Promise((r) => probe.close(r));
  let ollama = null;

  const self = {
    faults,
    seen,
    models,
    name,
    releases: `http://127.0.0.1:${makerPort}/releases`,
    host: `127.0.0.1:${makerPort}`,
    base: `http://127.0.0.1:${ollamaPort}`,
    size: () => files.length,
    /** A newer release, with another file. */
    release(next, bytes) {
      latest = next;
      files = bytes ?? files;
    },
    get running() {
      return ollama !== null;
    },
    /** What starting the program does. */
    start() {
      if (ollama) return;
      seen.starts++;
      ollama = http.createServer((q, s) => void answer(q, s).catch(() => s.destroy()));
      ollama.on('error', () => undefined);
      ollama.listen(ollamaPort, '127.0.0.1');
    },
    stop() {
      ollama?.close();
      ollama?.closeAllConnections();
      ollama = null;
    },
    async close() {
      this.stop();
      maker.closeAllConnections();
      await new Promise((r) => maker.close(r));
    },
  };
  return self;
}

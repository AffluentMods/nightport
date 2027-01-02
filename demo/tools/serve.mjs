// Serves demo/dist as the website would, as static files under /demo/: its headers, compressed, and nothing else.
//   node demo/tools/serve.mjs [port]      (0 or none: any free one; it prints the address)
import { createReadStream, existsSync, statSync } from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { createGzip } from 'node:zlib';

const ROOT = path.join(import.meta.dirname, '..', 'dist');
/** What the site sends with every static file. The rules for scripts are in the page itself (vite.demo.config.mts). */
const SITE_HEADERS = {
  'content-security-policy': "frame-ancestors 'none'",
  'x-frame-options': 'DENY',
  'x-content-type-options': 'nosniff',
};
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.bin': 'application/octet-stream',
};

/** Starts it; `base` is the folder it answers under, as on the site. */
export function serve(port = 0, base = '/demo/') {
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    const rel = decodeURIComponent(url.pathname.slice(base.length)) || 'index.html';
    const file = path.join(ROOT, rel);
    if (!url.pathname.startsWith(base) || !file.startsWith(ROOT) || !existsSync(file) || !statSync(file).isFile()) {
      res.writeHead(404).end('Not found');
      return;
    }
    const type = TYPES[path.extname(file)] ?? 'application/octet-stream';
    const head = { 'content-type': type, ...SITE_HEADERS };
    if (/text|javascript|svg/.test(type)) {
      res.writeHead(200, { ...head, 'content-encoding': 'gzip' });
      createReadStream(file).pipe(createGzip()).pipe(res);
    } else {
      res.writeHead(200, head);
      createReadStream(file).pipe(res);
    }
  });
  return new Promise((done) =>
    server.listen(port, '127.0.0.1', () =>
      done({ url: `http://127.0.0.1:${server.address().port}${base}`, close: () => server.close() }),
    ),
  );
}

if (process.argv[1] && import.meta.filename === path.resolve(process.argv[1]))
  console.log((await serve(Number(process.argv[2]) || 0)).url);

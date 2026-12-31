import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import type { FilePreview } from './shared/types';

const escape = (s: string) =>
  s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');

// A short-lived snapshot. Never expose a project directory or hand file URLs to the OS.
export async function openBrowserPreview(p: FilePreview, launch: (url: string) => Promise<void>) {
  if (p.kind === 'none' || p.kind === 'pdf') throw new Error('Use the desktop viewer for this file.');
  const body =
    p.kind === 'html'
      ? '<iframe sandbox title="Preview" srcdoc="' + escape(p.text) + '"></iframe>'
      : p.kind === 'image'
        ? '<img alt="Preview" src="' + escape(p.dataUrl) + '">'
        : p.kind === 'media'
          ? (p.video ? '<video controls' : '<audio controls') +
            ' src="' +
            escape(p.dataUrl) +
            '"></' +
            (p.video ? 'video' : 'audio') +
            '>'
          : '<pre>' + escape(p.text) + '</pre>';
  const token = '/' + randomUUID();
  const server = createServer((req, res) => {
    if ((req.method !== 'GET' && req.method !== 'HEAD') || req.url !== token || req.headers.host !== host) {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'Referrer-Policy': 'no-referrer',
      'Content-Security-Policy':
        "default-src 'none'; style-src 'unsafe-inline'; frame-src 'self'; img-src data:; media-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
      'X-Content-Type-Options': 'nosniff',
      Connection: 'close',
    });
    // A metadata check must not consume the one-time navigation.
    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    res.end(
      '<!doctype html><title>Nightport preview</title><style>body{margin:0;background:#12141a;color:#eee;display:grid;min-height:100vh;place-items:center}iframe{border:0;background:white;width:100%;height:100vh}video,img{max-width:100%;max-height:100vh}pre{max-width:90vw;white-space:pre-wrap;overflow-wrap:anywhere}</style>' +
        (p.kind === 'html'
          ? '<aside style="font:14px system-ui;padding:10px">One-time snapshot. For linked files, use Show in folder in Nightport and open the original HTML if you trust it.</aside>'
          : '') +
        body,
    );
    server.close();
  });
  let host = '';
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  try {
    const addr = server.address();
    if (!addr || typeof addr === 'string') throw new Error('No local preview address.');
    host = '127.0.0.1:' + addr.port;
    const timer = setTimeout(() => {
      server.close();
      server.closeAllConnections();
    }, 60000);
    timer.unref();
    server.once('close', () => clearTimeout(timer));
    server.unref();
    await launch('http://' + host + token);
  } catch (e) {
    server.close();
    throw e;
  }
}

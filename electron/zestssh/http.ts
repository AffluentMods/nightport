import { request } from 'node:http';
import { assertLoopbackMcpUrl, type ZestSshHttpTransport } from './transport';
import { ZESTSSH_MAX_RESPONSE_BYTES } from './types';

// Direct loopback only. No proxy, cookies, redirect following, or retry.
export const desktopTransport: ZestSshHttpTransport = {
  async request(req) {
    const url = assertLoopbackMcpUrl(req.url, Number(new URL(req.url).port));
    const timeout = AbortSignal.timeout(req.timeoutMs);
    return new Promise((resolve, reject) => {
      const call = request(
        url,
        {
          agent: false,
          method: req.method,
          headers: req.headers,
          signal: req.signal ? AbortSignal.any([timeout, req.signal]) : timeout,
        },
        (res) => {
          const chunks: Buffer[] = [];
          let bytes = 0;
          res.on('error', reject);
          res.on('data', (chunk: Buffer) => {
            bytes += chunk.length;
            if (bytes > ZESTSSH_MAX_RESPONSE_BYTES) {
              res.destroy(new Error('Response too large'));
              return;
            }
            chunks.push(chunk);
          });
          res.on('end', () =>
            resolve({
              status: res.statusCode ?? 0,
              headers: Object.fromEntries(
                Object.entries(res.headers).filter((pair): pair is [string, string] => typeof pair[1] === 'string'),
              ),
              body: Buffer.concat(chunks).toString('utf8'),
            }),
          );
        },
      );
      call.on('error', reject);
      call.end(req.body);
    });
  },
};

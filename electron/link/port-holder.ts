// Which program has a port of this computer, when Windows tells it. Only its name, for the page that says to close it.
import { execFile } from 'node:child_process';
import path from 'node:path';

const WAIT_MS = 4000;

/** The process that listens on a port, from what `netstat -ano -p tcp` prints (its words are in Windows' language). */
export function pidOn(netstat: string, port: number): number | null {
  for (const line of netstat.split(/\r?\n/)) {
    const [proto, local, remote, , pid] = line.trim().split(/\s+/);
    if (proto !== 'TCP' || !local?.endsWith(`:${port}`)) continue;
    // A listener has nobody at the other end.
    if (remote !== '0.0.0.0:0' && remote !== '[::]:0') continue;
    const n = Number(pid);
    if (Number.isInteger(n) && n > 0) return n;
  }
  return null;
}

/** The program's name, from what `tasklist /FO CSV /NH` prints for one process. */
export function nameIn(tasklist: string): string | null {
  const name = /^"([^"]+)"/m.exec(tasklist)?.[1]?.replace(/\.exe$/i, '');
  return name && name.length <= 80 ? name : null;
}

const run = (tool: string, args: string[]): Promise<string> =>
  new Promise((resolve, reject) =>
    execFile(
      path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', tool),
      args,
      { windowsHide: true, timeout: WAIT_MS, maxBuffer: 4 * 1024 * 1024 },
      (e, out) => (e ? reject(e) : resolve(String(out))),
    ),
  );

/** Null when it isn't told: no Windows, no rights, or it let go of the port meanwhile. */
export async function portHolder(port: number): Promise<string | null> {
  if (process.platform !== 'win32') return null;
  try {
    const pid = pidOn(await run('netstat.exe', ['-ano', '-p', 'tcp']), port);
    if (pid === null || pid === process.pid) return null;
    return nameIn(await run('tasklist.exe', ['/FI', `PID eq ${pid}`, '/FO', 'CSV', '/NH']));
  } catch {
    return null;
  }
}

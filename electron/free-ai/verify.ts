// Before anything of the download runs: is it the maker's? Its SHA-256 has to be the one in the maker's release, on
// every system. On Windows each program and library in it must then carry a valid signature of the maker (or of
// Microsoft, for its own runtime libraries), and on a Mac Apple's check must name the maker's team. Linux has no such
// signatures: there the checksum is all there is, and it can't tell a release that was itself tampered with.
import { execFile } from 'node:child_process';
import { open } from 'node:fs/promises';
import path from 'node:path';
import { Stop } from './problems';
import { programIn, whatIsIn } from './program';

export interface Ran {
  ok: boolean;
  out: string;
  err: string;
}
export type Run = (file: string, args: string[], env?: Record<string, string>) => Promise<Ran>;

export const run: Run = (file, args, env) =>
  new Promise((resolve) => {
    execFile(
      file,
      args,
      { timeout: 180_000, windowsHide: true, maxBuffer: 16 * 1024 * 1024, env: { ...process.env, ...env } },
      (e, out, err) => resolve({ ok: !e, out: String(out), err: String(err) || (e?.message ?? '') }),
    );
  });

/** The line for one file in "sha256sum" form: 64 hex digits, blanks, perhaps "./", the name. */
export function checksumOf(list: string, name: string): string | null {
  for (const line of list.split('\n')) {
    const m = /^([0-9a-f]{64})\s+\*?(?:\.\/)?(\S+)\s*$/i.exec(line);
    if (m && m[2] === name) return m[1]!.toLowerCase();
  }
  return null;
}

/**
 * One part of a certificate's subject, or null when it isn't there exactly once or the line can't be read to its end.
 * With its quotes, as Windows writes it, and its escapes (RFC 4514): neither CN="Evil, O=Ollama Inc." nor
 * CN=Evil\, O=Ollama Inc. names a maker.
 */
export function partOf(subject: string, key: string): string | null {
  const re = /\s*([^=,"\\]+?)\s*=\s*(?:"((?:[^"]|"")*)"|((?:\\[\da-f]{2}|\\[^]|[^,"\\])*))\s*(,|$)/giy;
  const found: string[] = [];
  for (let m: RegExpExecArray | null, more = subject !== ''; more; more = m[4] === ',') {
    m = re.exec(subject);
    if (!m) return null;
    if (m[1] === key) found.push(m[2] !== undefined ? m[2].replaceAll('""', '"').trim() : plainValue(m[3]!));
  }
  return found.length === 1 ? found[0]! : null;
}

/** A value without its escapes: `\,` is a comma, and `\C3\BC` are the bytes of a letter. */
const plainValue = (v: string): string =>
  v
    .trim()
    .replace(/((?:\\[\da-f]{2})+)|\\([^])/gi, (_all, bytes?: string, sign?: string) =>
      bytes ? Buffer.from(bytes.replaceAll('\\', ''), 'hex').toString('utf8') : sign!,
    );

/**
 * Every file below `dir`, and its first four bytes: those say whether it is a program, whatever its name. A link that
 * leads out stops it (whatIsIn), so what is loaded by a link's name is always a file that is looked at here.
 */
async function firstBytes(dir: string): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (const file of (await whatIsIn(dir)).files) {
    const f = await open(path.join(dir, file), 'r');
    try {
      const { buffer, bytesRead } = await f.read(Buffer.alloc(4), 0, 4, 0);
      out.set(file, buffer.subarray(0, bytesRead).toString('hex'));
    } finally {
      await f.close();
    }
  }
  return out;
}

/** The one that will be started has to be among what is checked: a script or a link in its place carries no signature. */
async function programAmong(dir: string, files: Map<string, string>, isProgram: (start: string) => boolean) {
  const exe = await programIn(dir);
  if (!exe || !isProgram(files.get(path.relative(dir, exe)) ?? ''))
    throw new Stop('notSigned', 'the program itself is not in it');
}

const SIGNATURES = `
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
$root = (Get-Item -LiteralPath $env:NIGHTPORT_CHECK).FullName
$files = @(Get-ChildItem -LiteralPath $root -Recurse -File -Force | ForEach-Object {
  $s = Get-AuthenticodeSignature -LiteralPath $_.FullName
  $who = if ($s.SignerCertificate) { $s.SignerCertificate.Subject } else { '' }
  @{ file = $_.FullName.Substring($root.Length + 1); status = [string]$s.Status; subject = [string]$who }
})
[Console]::WriteLine((ConvertTo-Json -InputObject @{ files = $files } -Depth 4 -Compress))
`;

interface Signed {
  file: string;
  status: string;
  subject: string;
}

/** What PowerShell said, or null when it isn't whole. */
function signedFiles(out: string): Signed[] | null {
  try {
    const { files } = JSON.parse(out) as { files?: unknown };
    const text = (v: unknown) => typeof v === 'string';
    return Array.isArray(files) && files.every((f: Signed) => f && text(f.file) && text(f.status) && text(f.subject))
      ? (files as Signed[])
      : null;
  } catch {
    return null;
  }
}

/** Windows didn't say who signed it, which is not the same as a wrong signature. */
export const UNREAD = 'signatures could not be read';

/**
 * Throws unless the program itself and every other one in `dir` is signed by `maker`. Microsoft's own libraries may be
 * Microsoft's.
 */
export async function checkWindows(dir: string, maker: string, go: Run = run): Promise<number> {
  const ps = path.join(
    process.env.SystemRoot ?? 'C:\\Windows',
    'System32',
    'WindowsPowerShell',
    'v1.0',
    'powershell.exe',
  );
  const r = await go(
    ps,
    ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(SIGNATURES, 'utf16le').toString('base64')],
    // Opened from PowerShell 7, its folders would come first here, and Windows PowerShell can't load those.
    { NIGHTPORT_CHECK: dir, PSModulePath: '' },
  );
  const said = r.ok ? signedFiles(r.out) : null;
  if (!said) throw new Stop('notSigned', `${UNREAD}: ${r.err.slice(0, 300)}`);
  const signed = new Map(said.map((s) => [s.file, s]));
  const files = await firstBytes(dir);
  await programAmong(dir, files, (start) => start.startsWith('4d5a'));
  let programs = 0;
  for (const [file, start] of files) {
    if (!start.startsWith('4d5a')) continue;
    programs++;
    const { status, subject } = signed.get(file) ?? { status: 'not listed', subject: '' };
    const by = partOf(subject, 'O');
    const fine = by === maker || (by === 'Microsoft Corporation' && /\.dll$/i.test(file));
    if (status !== 'Valid' || !fine) throw new Stop('notSigned', `${file}: ${status}, ${by ?? 'nobody'}`);
  }
  return programs;
}

/** Mach-O, for one kind of chip or several, in either byte order. */
const MACH_O = /^(?:cffaedfe|cefaedfe|feedfacf|feedface|cafebabe|bebafeca|cafebabf)$/;

/** The same on a Mac, by Apple's codesign: a Developer ID of exactly this team, and nothing changed since. */
export async function checkMac(dir: string, team: string, go: Run = run): Promise<number> {
  const all = await firstBytes(dir);
  await programAmong(dir, all, (start) => MACH_O.test(start));
  const files = [...all].filter(([, start]) => MACH_O.test(start)).map(([f]) => path.join(dir, f));
  const must =
    '=anchor apple generic and certificate 1[field.1.2.840.113635.100.6.2.6] exists and ' +
    `certificate leaf[field.1.2.840.113635.100.6.1.13] exists and certificate leaf[subject.OU] = "${team}"`;
  const r = await go('/usr/bin/codesign', ['--verify', '--strict', '-R', must, ...files]);
  if (!r.ok) throw new Stop('notSigned', r.err.slice(0, 300));
  return files.length;
}

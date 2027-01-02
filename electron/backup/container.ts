// The file a backup is: a first line that says what it is, a small header, the packed database, and at the end a
// checksum over everything before it. The checksum is looked at before anything inside is opened, so a file that
// was cut or changed is refused whole. It says nothing about who made the file: engine.ts trusts none.
// No Electron imports.
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { open, rename, rm, stat, statfs } from 'node:fs/promises';
import path from 'node:path';
import { Transform, type TransformCallback } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { constants, createGunzip, createGzip } from 'node:zlib';
import { z } from 'zod';
import { UserError } from '../store/repo';

export const BACKUP_EXTENSION = 'nightport-backup';
export const BACKUP_FORMAT = 1;
const MAGIC = Buffer.from('NIGHTPORT BACKUP\n', 'latin1');
const SQLITE = Buffer.from('SQLite format 3\0', 'latin1');
const SUM = 32;
const MAX_HEADER = 16 * 1024;
/** Nothing larger is read: a file that unpacks to more was not made by Nightport. */
export const MAX_UNPACKED = 16 * 1024 ** 3;
/** What stays free on a disk after a backup or putting one back. */
const SPARE = 64 * 1024 ** 2;

const Header = z.object({
  format: z.number().int().min(1),
  app: z.string().max(40),
  made: z.string().max(40),
  schema: z.number().int().min(1),
  unpacked: z.number().int().min(1),
});
export type BackupHeader = z.infer<typeof Header>;

export type FileKind = 'backup' | 'database' | 'other';

const DAMAGED = 'This backup is damaged: part of it is missing or was changed. Nothing was changed here.';
const gb = (n: number) =>
  n >= 1024 ** 3 ? `${(n / 1024 ** 3).toFixed(1)} GB` : `${Math.max(1, Math.ceil(n / 1024 ** 2))} MB`;

/** Free bytes where `dir` is; null when nobody can say. */
export type FreeSpace = (dir: string) => Promise<number | null>;
export const freeSpace: FreeSpace = async (dir) => {
  try {
    const s = await statfs(dir);
    return s.bavail * s.bsize;
  } catch {
    return null;
  }
};

/** A full disk in words; everything else as it is. */
export function inWords(e: unknown): Error {
  if (e instanceof UserError) return e;
  const err = e as NodeJS.ErrnoException & { errcode?: number };
  // 13 is SQLite's own number for a full disk.
  if (err.code === 'ENOSPC' || err.code === 'EDQUOT' || err.errcode === 13)
    return new UserError('The disk is full. Nothing was changed. Free some space and try again.', 'backup_no_room');
  return e instanceof Error ? e : new Error(String(e));
}

const refused = (e: unknown) => ['EPERM', 'EACCES', 'EROFS', 'EBUSY'].includes((e as NodeJS.ErrnoException).code ?? '');

/** Whether something is there. One that is there and may not be looked at counts. */
const isThere = (at: string) =>
  stat(at).then(
    () => true,
    (e: unknown) => refused(e),
  );

/** Why the chosen place didn't take the file, in words: a stick that was pulled out, a folder that is closed to me. */
async function whyNotWritten(e: unknown, target: string): Promise<Error> {
  const known = inWords(e);
  if (known instanceof UserError) return known;
  if (!(await isThere(path.dirname(target)))) return folderGone();
  const err = e as NodeJS.ErrnoException;
  if (refused(err))
    return err.syscall === 'rename'
      ? new UserError(
          'The file of that name is in use and was not replaced. Close the program that has it open, or choose another name.',
          'backup_name_taken',
        )
      : new UserError('Nightport may not save in that folder. Choose another.', 'backup_folder_closed');
  return stoppedAnswering(err) ?? known;
}

/** The same for a file that was chosen to be read. */
export async function whyNotRead(e: unknown, file: string): Promise<Error> {
  const known = inWords(e);
  if (known instanceof UserError) return known;
  if (!(await isThere(file)))
    return new UserError('That file is not there any more. Choose another.', 'backup_file_gone');
  const err = e as NodeJS.ErrnoException;
  if (refused(err))
    return new UserError(
      "Nightport can't read that file. Close the program that has it open, or choose another.",
      'backup_file_closed',
    );
  return stoppedAnswering(err) ?? known;
}

const folderGone = () => new UserError('That folder is not there any more. Choose another.', 'backup_folder_gone');
/** What Windows, a Mac and Linux say of a disk that fails or goes away in the middle. */
const stoppedAnswering = (e: NodeJS.ErrnoException) =>
  ['EIO', 'ENXIO', 'ENODEV', 'UNKNOWN', 'ETIMEDOUT', 'ENOTCONN'].includes(e.code ?? '')
    ? new UserError('That disk stopped answering. Nothing was changed. Choose another place.', 'backup_disk_gone')
    : null;

/** Before anything is made: the folder it goes to is there. */
export async function needFolder(dir: string): Promise<void> {
  if (!(await isThere(dir))) throw folderGone();
}

/** Stops before the first byte when the disk can't hold it. */
export async function needRoom(dir: string, bytes: number, free: FreeSpace = freeSpace): Promise<void> {
  const has = await free(dir);
  if (has !== null && has < bytes + SPARE)
    throw new UserError(
      `There is not enough room on the disk: it takes about ${gb(bytes + SPARE)}, and ${gb(has)} is free. Nothing was changed.`,
      'backup_no_room',
    );
}

/** Adds up what goes through it. */
class Sum extends Transform {
  readonly hash = createHash('sha256');
  override _transform(chunk: Buffer, _enc: BufferEncoding, done: TransformCallback) {
    this.hash.update(chunk);
    done(null, chunk);
  }
}

/** Ends the stream when more comes through than was said. */
class Limit extends Transform {
  seen = 0;
  constructor(private readonly most: number) {
    super();
  }
  override _transform(chunk: Buffer, _enc: BufferEncoding, done: TransformCallback) {
    this.seen += chunk.length;
    if (this.seen > this.most) done(new UserError(DAMAGED, 'backup_damaged'));
    else done(null, chunk);
  }
}

/** Packs `body` into `target`. The target has the whole file or nothing: it gets its name last. */
export async function pack(body: string, target: string, header: Omit<BackupHeader, 'unpacked'>): Promise<number> {
  const unpacked = (await stat(body)).size;
  const head = Buffer.from(JSON.stringify({ ...header, unpacked } satisfies BackupHeader), 'utf8');
  if (head.length > MAX_HEADER) throw new Error('The header is too long.');
  const start = Buffer.alloc(MAGIC.length + 4);
  MAGIC.copy(start);
  start.writeUInt32BE(head.length, MAGIC.length);
  const part = path.join(path.dirname(target), `.${path.basename(target)}.${randomUUID().slice(0, 8)}.part`);
  try {
    const sum = new Sum();
    const out = createWriteStream(part, { flags: 'wx' });
    sum.write(start);
    sum.write(head);
    await pipeline(createReadStream(body), createGzip({ level: constants.Z_BEST_SPEED }), sum, out);
    const f = await open(part, 'a');
    try {
      await f.appendFile(sum.hash.digest());
      await f.sync();
    } finally {
      await f.close();
    }
    // Read once more from the disk: a backup that can't be read is none.
    await checkSum(part);
    await rename(part, target);
  } catch (e) {
    await rm(part, { force: true }).catch(() => undefined);
    throw await whyNotWritten(e, target);
  }
  return (await stat(target)).size;
}

async function piece(file: string, from: number, length: number): Promise<Buffer> {
  const f = await open(file, 'r');
  try {
    const buf = Buffer.alloc(length);
    const { bytesRead } = await f.read(buf, 0, length, from);
    return buf.subarray(0, bytesRead);
  } finally {
    await f.close();
  }
}

export async function kindOf(file: string): Promise<FileKind> {
  const start = await piece(file, 0, MAGIC.length);
  if (start.equals(MAGIC)) return 'backup';
  return start.subarray(0, SQLITE.length).equals(SQLITE) ? 'database' : 'other';
}

async function checkSum(file: string): Promise<void> {
  const size = (await stat(file)).size;
  if (size <= MAGIC.length + 4 + SUM) throw new UserError(DAMAGED, 'backup_damaged');
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file, { end: size - SUM - 1 })) hash.update(chunk as Buffer);
  if (!hash.digest().equals(await piece(file, size - SUM, SUM))) throw new UserError(DAMAGED, 'backup_damaged');
}

/** Checks the whole file, then unpacks the database in it to `dest`. */
export async function unpack(file: string, dest: string, free: FreeSpace = freeSpace): Promise<BackupHeader> {
  if ((await kindOf(file)) !== 'backup') throw damaged();
  await checkSum(file);
  const size = (await stat(file)).size;
  const length = (await piece(file, MAGIC.length, 4)).readUInt32BE(0);
  const from = MAGIC.length + 4 + length;
  if (length > MAX_HEADER || from + SUM >= size) throw new UserError(DAMAGED, 'backup_damaged');
  let raw: unknown;
  try {
    raw = JSON.parse((await piece(file, MAGIC.length + 4, length)).toString('utf8'));
  } catch {
    throw new UserError(DAMAGED, 'backup_damaged');
  }
  // A later format may have another header: that it is later is told before the rest is read.
  const format = (raw as { format?: unknown } | null)?.format;
  if (typeof format === 'number' && format > BACKUP_FORMAT) throw tooNew();
  const parsed = Header.safeParse(raw);
  if (!parsed.success || parsed.data.unpacked > MAX_UNPACKED) throw new UserError(DAMAGED, 'backup_damaged');
  const header = parsed.data;
  // More than gzip can make of it.
  if (header.unpacked > (size - from - SUM) * 1100) throw damaged();
  // Here, and once more when the new database is made of it.
  await needRoom(path.dirname(dest), header.unpacked * 2, free);
  const limit = new Limit(header.unpacked);
  try {
    await pipeline(
      createReadStream(file, { start: from, end: size - SUM - 1 }),
      createGunzip(),
      limit,
      createWriteStream(dest, { flags: 'wx' }),
    );
  } catch (e) {
    // zlib's own words for a stream that isn't one.
    if ((e as NodeJS.ErrnoException).code?.startsWith('Z_')) throw new UserError(DAMAGED, 'backup_damaged');
    throw e;
  }
  if (limit.seen !== header.unpacked) throw new UserError(DAMAGED, 'backup_damaged');
  return header;
}

export const tooNew = () =>
  new UserError(
    'This backup was made by a newer Nightport than this one. Update Nightport, then choose it again. Nothing was changed here.',
    'backup_newer',
  );
export const damaged = () => new UserError(DAMAGED, 'backup_damaged');

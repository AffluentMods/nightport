// Zero-dependency hardened ZIP reader/writer for Nightport asset pack bundles.
// Validates every archive entry against path traversal, absolute paths, symlinks,
// Windows reserved names, CRC-32 mismatches, and zip-bomb size limits.
import { crc32, deflateRawSync, inflateRawSync } from 'node:zlib';

const SIG_LOCAL_FILE = 0x04034b50;
const SIG_CENTRAL_DIR = 0x02014b50;
const SIG_EOCD = 0x06054b50;

const MAX_ENTRIES = 25_000;
const MAX_ENTRY_BYTES = 32 * 1024 * 1024;
const MAX_TOTAL_BYTES = 128 * 1024 * 1024;
const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i;

export class UnsafeArchiveError extends Error {
  override name = 'UnsafeArchiveError';
}

export interface SafeZipEntry {
  path: string;
  data: Buffer;
}

/** Normalizes and validates an archive entry path. Rejects traversal, drive letters, NULs, and reserved names. */
export function sanitizeArchivePath(raw: string): string {
  if (!raw || raw.includes('\0')) throw new UnsafeArchiveError('Archive contains an empty or NUL path.');
  const normalized = raw.replace(/\\/g, '/');
  if (normalized.startsWith('/') || /^[a-zA-Z]:/.test(normalized)) {
    throw new UnsafeArchiveError(`Archive path must be relative: ${raw}`);
  }
  const parts = normalized.split('/').filter((p) => p.length > 0);
  if (parts.length === 0) throw new UnsafeArchiveError(`Archive path is empty: ${raw}`);
  for (const seg of parts) {
    if (seg === '.' || seg === '..') {
      throw new UnsafeArchiveError(`Archive path contains traversal segment: ${raw}`);
    }
    if (WINDOWS_RESERVED.test(seg) || seg.includes(':')) {
      throw new UnsafeArchiveError(`Archive path contains disallowed Windows name: ${raw}`);
    }
  }
  return parts.join('/');
}

function findEocd(buf: Buffer): number {
  const minOffset = Math.max(0, buf.length - 65_557);
  for (let i = buf.length - 22; i >= minOffset; i--) {
    if (buf.readUInt32LE(i) === SIG_EOCD) return i;
  }
  throw new UnsafeArchiveError('Invalid ZIP archive: End of Central Directory record not found.');
}

/** Reads and verifies all regular files from an asset pack ZIP buffer. */
export function readSafeZip(buf: Buffer): Map<string, Buffer> {
  if (buf.length < 22) throw new UnsafeArchiveError('Archive is too small to be a valid ZIP file.');
  const eocdOffset = findEocd(buf);
  const entryCount = buf.readUInt16LE(eocdOffset + 10);
  const cdSize = buf.readUInt32LE(eocdOffset + 12);
  const cdOffset = buf.readUInt32LE(eocdOffset + 16);

  if (entryCount > MAX_ENTRIES) {
    throw new UnsafeArchiveError(`Archive has ${entryCount} entries, exceeding limit ${MAX_ENTRIES}.`);
  }
  if (cdOffset + cdSize > eocdOffset) {
    throw new UnsafeArchiveError('Corrupt ZIP archive: Central Directory extends past EOCD.');
  }

  const files = new Map<string, Buffer>();
  let totalUncompressed = 0;
  let pos = cdOffset;

  for (let i = 0; i < entryCount; i++) {
    if (pos + 46 > cdOffset + cdSize || buf.readUInt32LE(pos) !== SIG_CENTRAL_DIR) {
      throw new UnsafeArchiveError('Corrupt ZIP archive: bad Central Directory header.');
    }
    const flags = buf.readUInt16LE(pos + 8);
    const method = buf.readUInt16LE(pos + 10);
    const expectedCrc = buf.readUInt32LE(pos + 16);
    const compressedSize = buf.readUInt32LE(pos + 20);
    const uncompressedSize = buf.readUInt32LE(pos + 24);
    const nameLen = buf.readUInt16LE(pos + 28);
    const extraLen = buf.readUInt16LE(pos + 30);
    const commentLen = buf.readUInt16LE(pos + 32);
    const externalAttr = buf.readUInt32LE(pos + 38);
    const localHeaderOffset = buf.readUInt32LE(pos + 42);

    const rawName = buf.subarray(pos + 46, pos + 46 + nameLen).toString('utf8');
    pos += 46 + nameLen + extraLen + commentLen;

    if (flags & 0x01) {
      throw new UnsafeArchiveError(`Encrypted ZIP entries are not supported: ${rawName}`);
    }

    // Reject POSIX symlinks (0o120000).
    const unixMode = (externalAttr >>> 16) & 0o170000;
    if (unixMode === 0o120000) {
      throw new UnsafeArchiveError(`Archive contains a symlink entry, which is forbidden: ${rawName}`);
    }

    // Skip explicit directory entries after validating their path.
    if (rawName.endsWith('/') || rawName.endsWith('\\')) {
      sanitizeArchivePath(rawName.slice(0, -1));
      continue;
    }

    const safePath = sanitizeArchivePath(rawName);
    if (files.has(safePath)) {
      throw new UnsafeArchiveError(`Archive contains duplicate entry: ${safePath}`);
    }

    if (uncompressedSize > MAX_ENTRY_BYTES) {
      throw new UnsafeArchiveError(`Archive entry ${safePath} exceeds max size (${MAX_ENTRY_BYTES} bytes).`);
    }
    totalUncompressed += uncompressedSize;
    if (totalUncompressed > MAX_TOTAL_BYTES) {
      throw new UnsafeArchiveError(`Archive total uncompressed size exceeds limit (${MAX_TOTAL_BYTES} bytes).`);
    }

    if (localHeaderOffset + 30 > buf.length || buf.readUInt32LE(localHeaderOffset) !== SIG_LOCAL_FILE) {
      throw new UnsafeArchiveError(`Corrupt ZIP local file header for: ${safePath}`);
    }
    const localNameLen = buf.readUInt16LE(localHeaderOffset + 26);
    const localExtraLen = buf.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    const dataEnd = dataStart + compressedSize;
    if (dataEnd > buf.length) {
      throw new UnsafeArchiveError(`Corrupt ZIP payload bounds for: ${safePath}`);
    }

    const compressed = buf.subarray(dataStart, dataEnd);
    let data: Buffer;
    if (method === 0) {
      data = Buffer.from(compressed);
    } else if (method === 8) {
      data = inflateRawSync(compressed, { maxOutputLength: MAX_ENTRY_BYTES });
    } else {
      throw new UnsafeArchiveError(`Unsupported ZIP compression method ${method} for: ${safePath}`);
    }

    if (data.length !== uncompressedSize) {
      throw new UnsafeArchiveError(`Size mismatch after inflating: ${safePath}`);
    }
    const actualCrc = crc32(data) >>> 0;
    if (actualCrc !== expectedCrc) {
      throw new UnsafeArchiveError(`CRC-32 mismatch for archive entry: ${safePath}`);
    }

    files.set(safePath, data);
  }

  return files;
}

/** Builds a clean standard ZIP buffer (Deflate) from safe relative entries. */
export function buildSafeZip(entries: readonly SafeZipEntry[]): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const safePath = sanitizeArchivePath(entry.path);
    const nameBuf = Buffer.from(safePath, 'utf8');
    const raw = entry.data;
    const checksum = crc32(raw) >>> 0;
    const deflated = deflateRawSync(raw);
    const useDeflate = deflated.length < raw.length;
    const method = useDeflate ? 8 : 0;
    const payload = useDeflate ? deflated : raw;

    const local = Buffer.alloc(30);
    local.writeUInt32LE(SIG_LOCAL_FILE, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6); // UTF-8 filename flag
    local.writeUInt16LE(method, 8);
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(0, 12);
    local.writeUInt32LE(checksum, 14);
    local.writeUInt32LE(payload.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    localParts.push(local, nameBuf, payload);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(SIG_CENTRAL_DIR, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(method, 10);
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(0, 14);
    central.writeUInt32LE(checksum, 16);
    central.writeUInt32LE(payload.length, 20);
    central.writeUInt32LE(raw.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE((0o100644 << 16) >>> 0, 38);
    central.writeUInt32LE(offset, 42);
    centralParts.push(central, nameBuf);

    offset += local.length + nameBuf.length + payload.length;
  }

  const cdBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(SIG_EOCD, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, cdBuf, eocd]);
}

// Reads one file out of a .zip without unpacking the rest (the claude.ai data export is a zip with
// conversations.json inside). Stored and deflated entries; ZIP64 archives are refused with a hint.
import { closeSync, fstatSync, openSync, readSync } from 'node:fs';
import { inflateRawSync } from 'node:zlib';

export class ZipError extends Error {
  override name = 'ZipError';
}

function readAt(fd: number, length: number, position: number): Buffer {
  const buf = Buffer.alloc(length);
  let got = 0;
  while (got < length) {
    const n = readSync(fd, buf, got, length - got, position + got);
    if (n === 0) throw new ZipError('The zip file ends early.');
    got += n;
  }
  return buf;
}

/** The first entry whose name `want` accepts, uncompressed, or null when there is none. */
export function readZipEntry(
  file: string,
  want: (name: string) => boolean,
  maxBytes: number,
): { name: string; data: Buffer } | null {
  const fd = openSync(file, 'r');
  try {
    const size = fstatSync(fd).size;
    const tailLen = Math.min(size, 22 + 65_535);
    const tail = readAt(fd, tailLen, size - tailLen);
    let eocd = -1;
    for (let i = tailLen - 22; i >= 0; i--) {
      if (tail.readUInt32LE(i) === 0x06054b50) {
        eocd = i;
        break;
      }
    }
    if (eocd < 0) throw new ZipError("That isn't a zip file.");
    const count = tail.readUInt16LE(eocd + 10);
    const cdSize = tail.readUInt32LE(eocd + 12);
    const cdOffset = tail.readUInt32LE(eocd + 16);
    if (count === 0xffff || cdOffset === 0xffffffff || cdSize === 0xffffffff)
      throw new ZipError('This zip is too large to read here. Unzip it and pick conversations.json instead.');
    const cd = readAt(fd, cdSize, cdOffset);
    let p = 0;
    for (let n = 0; n < count && p + 46 <= cd.length; n++) {
      if (cd.readUInt32LE(p) !== 0x02014b50) throw new ZipError('The zip file is damaged.');
      const flags = cd.readUInt16LE(p + 8);
      const method = cd.readUInt16LE(p + 10);
      const csize = cd.readUInt32LE(p + 20);
      const usize = cd.readUInt32LE(p + 24);
      const nameLen = cd.readUInt16LE(p + 28);
      const extraLen = cd.readUInt16LE(p + 30);
      const commentLen = cd.readUInt16LE(p + 32);
      const local = cd.readUInt32LE(p + 42);
      const name = cd.toString(flags & 0x800 ? 'utf8' : 'latin1', p + 46, p + 46 + nameLen);
      p += 46 + nameLen + extraLen + commentLen;
      if (!want(name)) continue;
      if (csize === 0xffffffff || usize === 0xffffffff || local === 0xffffffff)
        throw new ZipError('This zip is too large to read here. Unzip it and pick conversations.json instead.');
      if (flags & 0x1) throw new ZipError('The zip file is encrypted.');
      if (usize > maxBytes) throw new ZipError(`${name} is too large to import.`);
      const header = readAt(fd, 30, local);
      if (header.readUInt32LE(0) !== 0x04034b50) throw new ZipError('The zip file is damaged.');
      const start = local + 30 + header.readUInt16LE(26) + header.readUInt16LE(28);
      const raw = readAt(fd, csize, start);
      if (method === 0) return { name, data: raw };
      if (method === 8) return { name, data: inflateRawSync(raw, { maxOutputLength: maxBytes }) };
      throw new ZipError(`${name} is compressed in a way Nightport can't read. Unzip it and pick the file instead.`);
    }
    return null;
  } finally {
    closeSync(fd);
  }
}

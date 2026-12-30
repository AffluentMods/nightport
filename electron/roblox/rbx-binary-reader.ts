// The scripts inside a binary Roblox model or place (.rbxm, .rbxl), read without any other program and never run. It
// unpacks no more than its limits, and says so when it couldn't read all of a file.
import { zstdDecompressSync } from 'node:zlib';

export interface ExtractedScript {
  className: 'Script' | 'LocalScript' | 'ModuleScript';
  source: string;
}

export interface BinaryInspectionResult {
  validHeader: boolean;
  scriptClasses: ('Script' | 'LocalScript' | 'ModuleScript')[];
  scripts: ExtractedScript[];
  /** Why not all of it could be read. With one, the file is never said to be clean. */
  unparsedReason?: string;
}

const RBX_BINARY_MAGIC = Buffer.from([
  0x3c, 0x72, 0x6f, 0x62, 0x6c, 0x6f, 0x78, 0x21, 0x89, 0xff, 0x0d, 0x0a, 0x1a, 0x0a,
]);
const ZSTD_MAGIC = Buffer.from([0x28, 0xb5, 0x2f, 0xfd]);
const MAX_CHUNK_UNCOMPRESSED = 16 * 1024 * 1024;
const MAX_TOTAL_UNCOMPRESSED = 32 * 1024 * 1024;
const SCRIPT_CLASSES = new Set(['Script', 'LocalScript', 'ModuleScript']);

/** What Studio packs its places with today. */
function unzstd(src: Buffer, length: number): Buffer {
  const out = zstdDecompressSync(src, { maxOutputLength: Math.max(1, length) });
  if (out.length !== length) throw new Error(`Zstd decoded length mismatch (expected ${length}, got ${out.length}).`);
  return out;
}

/** One LZ4 block, never longer than it says it is. */
export function decompressLz4Block(src: Buffer, uncompressedLen: number): Buffer {
  if (uncompressedLen < 0 || uncompressedLen > MAX_CHUNK_UNCOMPRESSED) {
    throw new Error('LZ4 uncompressed length exceeds safe limit.');
  }
  const out = Buffer.alloc(uncompressedLen);
  let sp = 0;
  let dp = 0;
  const srcLen = src.length;

  while (sp < srcLen) {
    const token = src[sp++]!;
    let litLen = token >> 4;
    if (litLen === 15) {
      let b = 255;
      while (b === 255) {
        if (sp >= srcLen) throw new Error('Truncated LZ4 literal length.');
        b = src[sp++]!;
        litLen += b;
      }
    }
    if (sp + litLen > srcLen || dp + litLen > uncompressedLen) {
      throw new Error('LZ4 literal length out of bounds.');
    }
    src.copy(out, dp, sp, sp + litLen);
    sp += litLen;
    dp += litLen;
    if (sp >= srcLen) break;

    if (sp + 2 > srcLen) throw new Error('Truncated LZ4 match offset.');
    const offset = src[sp]! | (src[sp + 1]! << 8);
    sp += 2;
    if (offset === 0 || offset > dp) throw new Error('Invalid LZ4 match offset.');

    let matchLen = (token & 0x0f) + 4;
    if ((token & 0x0f) === 15) {
      let b = 255;
      while (b === 255) {
        if (sp >= srcLen) throw new Error('Truncated LZ4 match length.');
        b = src[sp++]!;
        matchLen += b;
      }
    }
    if (dp + matchLen > uncompressedLen) {
      throw new Error('LZ4 match length exceeds output buffer.');
    }
    // Byte-by-byte copy handles overlapping RLE matches accurately.
    for (let k = 0; k < matchLen; k++) {
      out[dp] = out[dp - offset]!;
      dp++;
    }
  }

  if (dp !== uncompressedLen) {
    throw new Error(`LZ4 decoded length mismatch (expected ${uncompressedLen}, got ${dp}).`);
  }
  return out;
}

/**
 * The scripts in a binary model or place. A chunk that is cut off, too big or packed some other way ends it, with the
 * reason: what was found until then is still told.
 */
export function inspectRobloxBinary(bytes: Buffer): BinaryInspectionResult {
  if (bytes.length < 32 || !bytes.subarray(0, 14).equals(RBX_BINARY_MAGIC)) {
    return {
      validHeader: false,
      scriptClasses: [],
      scripts: [],
      unparsedReason: 'Binary .rbxm/.rbxl file does not have a valid Roblox binary header.',
    };
  }

  const classMap = new Map<number, { className: string; count: number }>();
  const scriptClasses: ('Script' | 'LocalScript' | 'ModuleScript')[] = [];
  const scripts: ExtractedScript[] = [];
  let offset = 32;
  let totalUncompressed = 0;
  let sawEnd = false;

  while (offset + 16 <= bytes.length) {
    const chunkType = bytes.subarray(offset, offset + 4).toString('ascii');
    const compressedLen = bytes.readUInt32LE(offset + 4);
    const uncompressedLen = bytes.readUInt32LE(offset + 8);
    offset += 16;

    const payloadLen = compressedLen > 0 ? compressedLen : uncompressedLen;
    if (offset + payloadLen > bytes.length) {
      return {
        validHeader: true,
        scriptClasses,
        scripts,
        unparsedReason: `Truncated Roblox binary chunk "${chunkType}".`,
      };
    }

    if (chunkType === 'END\0') {
      sawEnd = true;
      break;
    }

    if (uncompressedLen > MAX_CHUNK_UNCOMPRESSED || totalUncompressed + uncompressedLen > MAX_TOTAL_UNCOMPRESSED) {
      return {
        validHeader: true,
        scriptClasses,
        scripts,
        unparsedReason: `Roblox binary chunk "${chunkType}" exceeds safe decompression limit.`,
      };
    }

    const rawSlice = bytes.subarray(offset, offset + payloadLen);
    offset += payloadLen;

    let chunkData: Buffer;
    if (compressedLen === 0) {
      chunkData = rawSlice;
    } else {
      try {
        chunkData = rawSlice.subarray(0, 4).equals(ZSTD_MAGIC)
          ? unzstd(rawSlice, uncompressedLen)
          : decompressLz4Block(rawSlice, uncompressedLen);
      } catch (e) {
        return {
          validHeader: true,
          scriptClasses,
          scripts,
          unparsedReason: `Could not decompress Roblox binary chunk "${chunkType}": ${e instanceof Error ? e.message : String(e)}`,
        };
      }
    }
    totalUncompressed += chunkData.length;

    if (chunkType === 'INST') {
      if (chunkData.length < 13) continue;
      const classId = chunkData.readUInt32LE(0);
      const nameLen = chunkData.readUInt32LE(4);
      if (8 + nameLen + 5 > chunkData.length) continue;
      const className = chunkData.subarray(8, 8 + nameLen).toString('utf8');
      const count = chunkData.readUInt32LE(8 + nameLen + 1);
      classMap.set(classId, { className, count });
      if (SCRIPT_CLASSES.has(className)) {
        scriptClasses.push(className as 'Script' | 'LocalScript' | 'ModuleScript');
      }
    } else if (chunkType === 'PROP') {
      if (chunkData.length < 9) continue;
      const classId = chunkData.readUInt32LE(0);
      const cls = classMap.get(classId);
      if (!cls || !SCRIPT_CLASSES.has(cls.className)) continue;
      const propNameLen = chunkData.readUInt32LE(4);
      if (8 + propNameLen + 1 > chunkData.length) continue;
      const propName = chunkData.subarray(8, 8 + propNameLen).toString('utf8');
      const propType = chunkData[8 + propNameLen]!;
      // Type 0x01 = String (used by Script/LocalScript/ModuleScript Source / ProtectedString)
      if (propName === 'Source' && propType === 0x01) {
        let p = 8 + propNameLen + 1;
        for (let i = 0; i < cls.count; i++) {
          if (p + 4 > chunkData.length) break;
          const sLen = chunkData.readUInt32LE(p);
          p += 4;
          if (p + sLen > chunkData.length) break;
          const source = chunkData.subarray(p, p + sLen).toString('utf8');
          p += sLen;
          scripts.push({ className: cls.className as 'Script' | 'LocalScript' | 'ModuleScript', source });
        }
      }
    }
  }

  if (!sawEnd) {
    return {
      validHeader: true,
      scriptClasses,
      scripts,
      unparsedReason: 'Binary .rbxm/.rbxl ended without an END chunk.',
    };
  }

  return { validHeader: true, scriptClasses, scripts };
}

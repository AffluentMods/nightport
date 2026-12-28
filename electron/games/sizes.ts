// How heavy a game's models and textures are, against what its players' hardware carries. Unreal keeps those numbers
// in its own asset files, so its editor is asked for them; Unity and Godot games have the files people made, whose
// first bytes say it. Only ever a warning: a big statue can be right, and that is for whoever makes the game to say.
import { open, readdir } from 'node:fs/promises';
import path from 'node:path';
import { glbTriangles } from '../create/providers';
import type { GameCheckId, GameProblem } from '../shared/game';
import type { FoundGame } from './detect';
import type { Reading } from './read';

export interface Sized {
  /** From the game's folder, or the engine's name for it. */
  file: string;
  triangles?: number;
  /** How many versions of itself a model has, the full one included. */
  lods?: number;
  /** Unreal draws only as much of it as is seen. */
  nanite?: boolean;
  width?: number;
  height?: number;
}

export interface Sizes {
  items: Sized[];
  /** Models in a format only the engine can read. */
  unread: number;
}

/** What one asset may cost before it is worth a look. Android is a phone or a standalone headset. */
export const LIMITS = {
  android: { triangles: 50_000, alone: 10_000, pixels: 2048 },
  computer: { triangles: 250_000, alone: Infinity, pixels: 4096 },
} as const;

const n = (x: number) => x.toLocaleString('en-US');

/** Unreal's own numbers, asked by a script of ours that changes nothing and writes one file. */
export const unrealSizesScript = (report: string, mounts: string[]) => `import json
import unreal

registry = unreal.AssetRegistryHelpers.get_asset_registry()
registry.search_all_assets(True)
items = []
for mount in ${JSON.stringify(mounts)}:
    for asset in registry.get_assets_by_path(mount, recursive=True):
        kind = str(asset.asset_class_path.asset_name)
        if kind not in ("StaticMesh", "SkeletalMesh", "Texture2D"):
            continue
        item = {"file": str(asset.package_name)}
        tag = asset.get_tag_value
        if kind == "Texture2D":
            size = str(tag("Dimensions") or "").split("x")
            if len(size) >= 2 and size[0].isdigit() and size[1].isdigit():
                item["width"], item["height"] = int(size[0]), int(size[1])
                cap = str(tag("MaxTextureSize") or "")
                if cap.isdigit() and int(cap) > 0:
                    item["width"], item["height"] = min(int(cap), item["width"]), min(int(cap), item["height"])
        else:
            if str(tag("Triangles") or "").isdigit():
                item["triangles"] = int(str(tag("Triangles")))
            if str(tag("LODs") or "").isdigit():
                item["lods"] = int(str(tag("LODs")))
            item["nanite"] = str(tag("NaniteEnabled")) == "True"
        items.append(item)
with open(${JSON.stringify(report)}, "w", encoding="utf-8") as out:
    json.dump({"items": items, "unread": 0}, out)
`;

/** Folders that hold what an engine made, or somebody else's work. */
const SKIP = /^(\..*|Library|Temp|Obj|Logs|Build|Builds|UserSettings|addons|node_modules|Saved|Intermediate)$/i;
const MAX_FILES = 20_000;
/** A model's own description of itself is never near this long. */
const MAX_HEAD = 32_000_000;

/** The size of a PNG or JPEG from its first bytes; null when they don't say. */
export function pictureSize(b: Buffer): { width: number; height: number } | null {
  if (b.length >= 24 && b.toString('latin1', 1, 4) === 'PNG')
    return { width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
  if (b[0] !== 0xff || b[1] !== 0xd8) return null;
  for (let at = 2; at + 9 < b.length; ) {
    if (b[at] !== 0xff) return null;
    const mark = b[at + 1]!;
    if (mark === 0xff) {
      at++;
      continue;
    }
    // The frame's header, whichever kind of JPEG it is; C4, C8 and CC are other things.
    if (mark >= 0xc0 && mark <= 0xcf && mark !== 0xc4 && mark !== 0xc8 && mark !== 0xcc)
      return { width: b.readUInt16BE(at + 7), height: b.readUInt16BE(at + 5) };
    at += 2 + b.readUInt16BE(at + 2);
  }
  return null;
}

async function head(file: string, kind: 'model' | 'picture'): Promise<Buffer> {
  const f = await open(file, 'r');
  try {
    const read = async (bytes: number) => {
      const b = Buffer.alloc(bytes);
      const { bytesRead } = await f.read(b, 0, bytes, 0);
      return b.subarray(0, bytesRead);
    };
    if (kind === 'picture') return await read(256 * 1024);
    const start = await read(20);
    if (start.length < 20 || start.toString('latin1', 0, 4) !== 'glTF') return start;
    return await read(Math.min(MAX_HEAD, 20 + start.readUInt32LE(12)));
  } finally {
    await f.close();
  }
}

/** Reads the first bytes of every model and picture in the game's folder. */
export async function lookAtFiles(dir: string, stopped: () => boolean = () => false): Promise<Sizes> {
  const out: Sizes = { items: [], unread: 0 };
  let seen = 0;
  const walk = async (at: string): Promise<void> => {
    const here = await readdir(at, { withFileTypes: true }).catch(() => []);
    for (const d of here) {
      if (stopped() || seen >= MAX_FILES) return;
      const full = path.join(at, d.name);
      if (d.isDirectory()) {
        if (!SKIP.test(d.name)) await walk(full);
        continue;
      }
      const ext = /\.(glb|png|jpe?g|fbx|gltf|blend|obj)$/i.exec(d.name)?.[1]?.toLowerCase();
      if (!d.isFile() || !ext) continue;
      seen++;
      if (['fbx', 'gltf', 'blend', 'obj'].includes(ext)) {
        out.unread++;
        continue;
      }
      const file = path.relative(dir, full).replaceAll('\\', '/');
      try {
        const b = await head(full, ext === 'glb' ? 'model' : 'picture');
        if (ext === 'glb') {
          const triangles = glbTriangles(b);
          if (triangles) out.items.push({ file, triangles });
          else out.unread++;
        } else {
          const size = pictureSize(b);
          if (size) out.items.push({ file, ...size });
        }
      } catch {
        // In use, or gone meanwhile.
      }
    }
  };
  await walk(dir);
  return out;
}

/** The changes that can make an earlier look at the sizes old: code never does. */
export const changesSizes = (files: string[]): string[] =>
  files.filter((f) => /\.(uasset|uexp|ubulk|glb|gltf|png|jpe?g|fbx|obj|blend)$/i.test(f));

/** The changed files that matter to a check. */
export const filesFor = (id: GameCheckId, files: string[] | null) =>
  id === 'sizes' && files ? changesSizes(files) : files;

/** What is over the line, the heaviest first. */
export function readSizes(sizes: Sizes | null, game: Pick<FoundGame, 'android' | 'vr'>): Reading {
  if (!sizes) return { state: 'failed', summary: 'The engine ended without the sizes', problems: [] };
  const limit = game.android ? LIMITS.android : LIMITS.computer;
  const where = !game.android ? 'a computer' : game.vr ? 'a standalone headset' : 'a phone';
  const over: { by: number; problem: GameProblem }[] = [];
  const warn = (file: string, by: number, text: string) =>
    over.push({ by, problem: { kind: 'warning', file, line: null, text } });
  for (const i of sizes.items) {
    const side = Math.max(i.width ?? 0, i.height ?? 0);
    if (side > limit.pixels)
      warn(
        i.file,
        side / limit.pixels,
        `${n(i.width!)} x ${n(i.height!)} pixels. Over ${n(limit.pixels)} is a lot for ${where}.`,
      );
    // Android draws the plain model instead of Nanite's, and these are that one's triangles.
    if (!i.triangles || (i.nanite && !game.android)) continue;
    if (i.triangles > limit.triangles)
      warn(
        i.file,
        i.triangles / limit.triangles,
        `${n(i.triangles)} triangles. Over ${n(limit.triangles)} is a lot for ${where}.`,
      );
    else if (i.lods === 1 && i.triangles > limit.alone)
      warn(
        i.file,
        i.triangles / limit.triangles,
        `${n(i.triangles)} triangles and no simpler version for the distance (LOD).`,
      );
  }
  const heavy = new Set(over.map((o) => o.problem.file)).size;
  const looked = `${n(sizes.items.length)} asset${sizes.items.length === 1 ? '' : 's'} looked at`;
  const unread = sizes.unread
    ? `. ${n(sizes.unread)} model file${sizes.unread === 1 ? '' : 's'} can only be measured in the engine`
    : '';
  return {
    state: 'passed',
    summary:
      (sizes.items.length
        ? `${looked}, ${heavy ? `${n(heavy)} heavy` : 'none too heavy'}`
        : 'No models or textures to look at yet') + unread,
    problems: over.sort((a, b) => b.by - a.by).map((o) => o.problem),
  };
}

export function parseSizes(report: string | null): Sizes | null {
  try {
    const s = JSON.parse(report ?? '') as Sizes;
    return Array.isArray(s.items) ? s : null;
  } catch {
    return null;
  }
}

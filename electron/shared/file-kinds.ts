// What a file is, from its extension: one table, so the Brain's dots, what opens in its own app and
// what a card can show or play never disagree. No Node imports: the page reads it too.
import type { GraphNode } from './types';

export type FileKind = NonNullable<GraphNode['fileKind']>;

const MODELS = ['.glb', '.gltf', '.fbx', '.obj', '.blend', '.stl', '.dae', '.3ds', '.rbxm', '.rbxmx'];
const PICTURES = ['.png', '.jpg', '.jpeg', '.webp', '.gif', '.svg', '.bmp', '.tga', '.psd', '.ico'];
const SOUNDS = ['.wav', '.mp3', '.ogg', '.flac', '.m4a', '.aac', '.opus'];
const DOCS = ['.md', '.markdown', '.txt', '.rst', '.adoc', '.html', '.pdf'];
const CODE =
  /^\.(ts|tsx|js|jsx|mjs|cjs|mts|cts|json|css|scss|less|py|rs|go|java|kt|kts|swift|dart|c|h|cc|cpp|hpp|cs|rb|php|lua|luau|sql|sh|ps1|bat|toml|yaml|yml|xml|gradle|vue|svelte|astro|ini|cfg)$/;

/** A path's extension, lower case, with its dot ("" when it has none). */
export function extOf(p: string): string {
  const name = p.replace(/\\/g, '/').split('/').pop() ?? '';
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(dot).toLowerCase() : '';
}

/** What a file is, for its dot and its preview. */
export function fileKindOf(p: string): FileKind {
  const ext = extOf(p);
  if (MODELS.includes(ext)) return 'asset_3d';
  if (PICTURES.includes(ext)) return 'asset_image';
  if (SOUNDS.includes(ext)) return 'asset_audio';
  if (DOCS.includes(ext)) return 'doc';
  if (CODE.test(ext)) return 'code';
  return 'other';
}

/**
 * Kinds that can run script when opened in their default app: an SVG in a browser (from file://),
 * a PDF reader's JavaScript, a .blend's auto-run Python, a Roblox model's scripts in Studio, a web page.
 */
const RUNS_SCRIPT = new Set(['.svg', '.pdf', '.blend', '.rbxm', '.rbxmx', '.html']);

/** Whether a file a model may have written opens safely in its own app: media and plain text only. */
export function opensSafely(p: string): boolean {
  const ext = extOf(p);
  if (RUNS_SCRIPT.has(ext)) return false;
  const kind = fileKindOf(p);
  return (
    kind === 'asset_3d' ||
    kind === 'asset_image' ||
    kind === 'asset_audio' ||
    ['.md', '.markdown', '.txt', '.csv'].includes(ext)
  );
}

const DOCUMENTS = new Set(['.pdf', '.json', '.docx', '.xlsx', '.pptx']);
export const VIDEOS = new Set(['.mp4', '.mov', '.m4v', '.webm', '.mkv', '.avi']);

/**
 * What "Open" in a chat hands to a file's own app, on my click: documents, pictures, sounds, videos
 * and 3D models. Never a program, a script or a web page.
 */
export const opensInApp = (p: string): boolean => opensSafely(p) || DOCUMENTS.has(extOf(p)) || VIDEOS.has(extOf(p));

/** What it says for any other file. */
export const NOT_OPENED =
  'Nightport opens documents, pictures, sounds, videos and 3D models in their own apps. Use "Show in folder" for this one.';

/** What a project's asset card (and the Brain's file card) can show or play, by extension, with its type. */
export const MEDIA_MIME: Readonly<Record<string, string>> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  // Not trusted: only ever the src of an <img>, where a picture runs no script and loads nothing from outside.
  '.svg': 'image/svg+xml',
  '.wav': 'audio/wav',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.opus': 'audio/ogg',
  '.flac': 'audio/flac',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  // A binary glTF model, drawn by three.js in the page.
  '.glb': 'model/gltf-binary',
};

/** Whether a card can show or play this file: one of the media above, in the project's assets folder. */
export function previewsInCard(rel: string): boolean {
  return /^assets\//i.test(rel.replace(/\\/g, '/')) && extOf(rel) in MEDIA_MIME;
}

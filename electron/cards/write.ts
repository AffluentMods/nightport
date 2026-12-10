// Writing a card back to its Markdown file: the properties the drawer edits, the body, or a new
// card in a folder of its scope. The file on disk is the card: nothing is kept anywhere else. A
// write never leaves its root, never follows a link, never touches a file the read rules deny, and
// a new card never replaces a file that is there. No Electron imports.
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
import path from 'node:path';
import type { BrainCardProps } from '../shared/types';
import { UserError } from '../store/repo';
import { createOnce, frontMatter, parseFrontMatter, writeAtomic, type PropValue } from '../vault/markdown';
import { CARD_STATUSES, CARD_TYPES, slugOf } from './model';
import type { CardRoot } from './index';

const BODY_MAX = 400_000;

export interface CardWriteDeps {
  roots(): CardRoot[];
  denied(abs: string): boolean;
}

const rootOf = (d: CardWriteDeps, scope: string): CardRoot => {
  const root = d.roots().find((r) => r.scope.toLowerCase() === scope.toLowerCase());
  if (!root) throw new UserError(`There is no project or playbook folder for "${scope}".`);
  return root;
};

/** A relative path made safe: no drive, no "..", no dot or empty segments. Null when it isn't. */
export function safeRel(input: string): string | null {
  const parts = input
    .replace(/\\/g, '/')
    .split('/')
    .map((s) => s.trim())
    .filter(Boolean);
  if (!parts.length) return '';
  // eslint-disable-next-line no-control-regex -- control characters are what it refuses
  if (parts.some((s) => s === '..' || s.startsWith('.') || /[<>:"|?*\u0000-\u001f]/.test(s) || s.length > 120))
    return null;
  return parts.join('/');
}

/** The file of a card, checked: inside its root for real (no link out), and readable by the rules. */
export function cardFile(d: CardWriteDeps, scope: string, rel: string): string {
  const root = rootOf(d, scope);
  const clean = safeRel(rel);
  if (!clean || !/\.(md|markdown)$/i.test(clean)) throw new UserError("That isn't a card's path.");
  if (root.include && !root.include(clean)) throw new UserError('That folder is not part of the playbooks.');
  const abs = path.join(root.dir, ...clean.split('/'));
  const realRoot = realpathSync.native(root.dir);
  // The folder it sits in must really be inside the root (a junction could point anywhere).
  let dir = path.dirname(abs);
  while (!existsSync(dir) && dir !== path.dirname(dir)) dir = path.dirname(dir);
  const realDir = realpathSync.native(dir);
  const inside = (p: string) => {
    const r = path.relative(realRoot, p);
    return r === '' || (!r.startsWith('..') && !path.isAbsolute(r));
  };
  if (!inside(realDir)) throw new UserError('That path leads outside its folder.');
  if (existsSync(abs)) {
    const st = lstatSync(abs);
    if (st.isSymbolicLink() || !st.isFile()) throw new UserError("That isn't a card's file.");
  }
  if (d.denied(abs)) throw new UserError('Your read rules keep that file from Nightport.');
  return abs;
}

function checkProps(p: BrainCardProps): void {
  if (!(CARD_TYPES as readonly string[]).includes(p.type)) throw new UserError('Pick a type from the list.');
  if (!(CARD_STATUSES as readonly string[]).includes(p.status)) throw new UserError('Pick a status from the list.');
  if (p.lastVerified !== null && !/^\d{4}-\d{2}-\d{2}$/.test(p.lastVerified))
    throw new UserError('The date last checked is written as a year, month and day, like 2026-12-10.');
  if (
    p.reviewCycleDays !== null &&
    !(Number.isInteger(p.reviewCycleDays) && p.reviewCycleDays > 0 && p.reviewCycleDays <= 3650)
  )
    throw new UserError('The review cycle is a number of days, from 1 to 3650.');
  if (p.domain.length > 80 || /[\r\n]/.test(p.domain)) throw new UserError('The domain is one short line.');
}

/** The properties as they go into the file: the card's own six first, then whatever else it had. */
function mergeProps(old: Record<string, string | string[]>, p: BrainCardProps, id?: string): Record<string, PropValue> {
  const out: Record<string, PropValue> = {};
  const ownId = typeof old.id === 'string' && old.id ? old.id : id;
  if (ownId) out.id = ownId;
  out.type = p.type;
  if (p.domain) out.domain = p.domain;
  if (p.status) out.status = p.status;
  if (p.lastVerified) out.last_verified = p.lastVerified;
  if (p.reviewCycleDays) out.review_cycle_days = p.reviewCycleDays;
  const mine = new Set(['id', 'type', 'domain', 'status', 'last_verified', 'review_cycle_days']);
  for (const [k, v] of Object.entries(old)) if (!mine.has(k)) out[k] = v;
  return out;
}

/** Saves a card's properties (and its body, when given) to its file. */
export function saveCardFile(
  d: CardWriteDeps,
  at: { scope: string; path: string },
  props: BrainCardProps,
  body?: string,
): void {
  checkProps(props);
  if (body !== undefined && body.length > BODY_MAX) throw new UserError('That is too long for one card.');
  const abs = cardFile(d, at.scope, at.path);
  if (!existsSync(abs)) throw new UserError('That card is no longer on disk.');
  const parsed = parseFrontMatter(readFileSync(abs, 'utf8'));
  const text = `${frontMatter(mergeProps(parsed.props, props))}${(body ?? parsed.body).replace(/^\s*\n/, '')}`;
  writeAtomic(abs, text.endsWith('\n') ? text : `${text}\n`);
}

/** Makes a new card in a folder of its scope. Never replaces a file. Returns its relative path. */
export function createCardFile(
  d: CardWriteDeps,
  input: { scope: string; folder: string; title: string; props: BrainCardProps; body: string },
): string {
  checkProps(input.props);
  const title = input.title.replace(/\s+/g, ' ').trim();
  if (!title || title.length > 160) throw new UserError('Give the card a title, up to 160 characters.');
  if (input.body.length > BODY_MAX) throw new UserError('That is too long for one card.');
  const folder = safeRel(input.folder);
  if (folder === null) throw new UserError("That folder name can't be used.");
  const slug = slugOf(title).slice(0, 80);
  let rel = '';
  let abs = '';
  for (let n = 1; n <= 50; n++) {
    rel = `${folder ? `${folder}/` : ''}${slug}${n > 1 ? `-${n}` : ''}.md`;
    abs = cardFile(d, input.scope, rel);
    if (!existsSync(abs)) break;
    if (n === 50) throw new UserError('There are already many cards with that name here. Pick another title.');
  }
  mkdirSync(path.dirname(abs), { recursive: true });
  const text = `${frontMatter(mergeProps({}, input.props, slug))}# ${title}\n\n${input.body.trim()}\n`;
  if (!createOnce(abs, text)) throw new UserError('A file with that name was just made there. Try again.');
  return rel;
}

/** The folders of a scope a new card may go in: its top two levels, plus the usual ones. */
export function cardFolders(d: CardWriteDeps, scope: string): string[] {
  const root = rootOf(d, scope);
  const out = new Set<string>();
  const walk = (dir: string, rel: string, depth: number) => {
    let names: string[] = [];
    try {
      names = readdirSync(dir);
    } catch {
      return;
    }
    for (const name of names) {
      if (name.startsWith('.') || name === 'node_modules' || out.size >= 200) continue;
      const childRel = rel ? `${rel}/${name}` : name;
      const abs = path.join(dir, name);
      try {
        const st = lstatSync(abs);
        if (!st.isDirectory() || st.isSymbolicLink()) continue;
      } catch {
        continue;
      }
      if (root.include && !root.include(`${childRel}/`)) continue;
      out.add(childRel);
      if (depth < 1) walk(abs, childRel, depth + 1);
    }
  };
  walk(root.dir, '', 0);
  return [...out].sort((a, b) => a.localeCompare(b));
}

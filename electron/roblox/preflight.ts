// What Nightport reads in a Roblox game's files itself, before somebody plays it: whether anything still falls back to
// R6 bodies, how many lights cast shadows, and what a reviewer looks for in its scripts (place-audit.ts), those inside
// model and place files too. It only reads files. The avatar setting, the lights and the scripts that are only in the
// place on Roblox can't be seen from here, so what it finds in order is the files, never the game as it plays.
import { opendir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { setImmediate as breathe } from 'node:timers/promises';
import type { Reading } from '../games/read';
import type { GameProblem } from '../shared/game';
import { NOT_OWN, PROJECT } from './ci-ladder';
import { type LuauToken, tokenizeLuau } from './luau-lexer';
import { type AuditFinding, auditLuauText, type FileFacts, paidRandomFindings } from './place-audit';
import { inspectRobloxBinary } from './rbx-binary-reader';

/**
 * Lights that cast shadows, in one place, on phones. Roblox names no number: this is the budget these games were made
 * with in WeldBox.
 */
export const SHADOW_LIGHTS = 8;

const TEXT_BYTES = 2 * 1024 * 1024;
const PLACE_BYTES = 32 * 1024 * 1024;
/** More entries than this and a folder isn't looked through to its end. */
const MOST = 50_000;
/** Not read: words about the game, and the place Rojo builds beside it for Studio. */
const NOT_READ = /^(?:docs|knowledge|local-test\.rbxlx?)$/i;

const LUAU = /\.luau?$/i;
const XML = /\.(?:rbxlx|rbxmx)$/i;
const BINARY = /\.(?:rbxl|rbxm)$/i;
const JSONS = /\.(?:project|model)\.json$/i;

export interface GameFiles {
  /** From the game's folder. */
  files: string[];
  /** Files that are code for luau-lsp to run before it checks anything, packages' too. */
  configs: string[];
  /** There was more than it goes through. */
  cut: boolean;
}

/** A game's own scripts, models and places by name. Links aren't followed. */
export async function gameFiles(dir: string): Promise<GameFiles> {
  const out: GameFiles = { files: [], configs: [], cut: false };
  let seen = 0;
  const walk = async (at: string, own: boolean): Promise<void> => {
    let entries;
    try {
      entries = await opendir(path.join(dir, at));
    } catch {
      return;
    }
    for await (const e of entries) {
      if (++seen > MOST) out.cut = true;
      if (out.cut) return;
      const file = at ? `${at}/${e.name}` : e.name;
      if (e.isDirectory()) {
        if (e.name === '.git' || e.name === 'node_modules') continue;
        await walk(file, own && !NOT_OWN.test(e.name) && !NOT_READ.test(e.name));
      } else if (/^\.config\.luau?$/i.test(e.name)) out.configs.push(file);
      else if (own && e.isFile() && !NOT_READ.test(e.name) && [LUAU, XML, BINARY, JSONS].some((r) => r.test(e.name)))
        out.files.push(file);
    }
  };
  await walk('', true);
  out.files.sort();
  return out;
}

const R6_PARTS = new Set(['Torso', 'Left Arm', 'Right Arm', 'Left Leg', 'Right Leg']);
const LIGHTS = new Set(['PointLight', 'SpotLight', 'SurfaceLight']);
const R15 =
  'Build for R15 only: use its part names (UpperTorso, LeftUpperArm) or HumanoidRootPart, and set the avatar type to R15 in Game Settings.';

const error = (file: string, line: number | null, text: string): GameProblem => ({ kind: 'error', file, line, text });
const warning = (file: string, line: number | null, text: string): GameProblem => ({
  kind: 'warning',
  file,
  line,
  text,
});

/** R6 in one script: its rig type, an avatar setting that allows it, and the parts only it has. */
export function r6InLuau(file: string, tokens: readonly LuauToken[]): GameProblem[] {
  const out: GameProblem[] = [];
  for (const [i, t] of tokens.entries()) {
    const said = tokens.slice(i, i + 5).map((x) => (x.kind === 'string' ? '"' : x.value));
    const name = said.join('');
    if (name === 'Enum.HumanoidRigType.R6') out.push(error(file, t.line, `This names the R6 rig type. ${R15}`));
    else if (name === 'Enum.GameAvatarType.R6' || name === 'Enum.GameAvatarType.PlayerChoice')
      out.push(error(file, t.line, `This names the ${said[4] === 'R6' ? 'R6' : 'Player Choice'} avatar type. ${R15}`));
    else if (t.kind === 'string' && R6_PARTS.has(t.value))
      out.push(error(file, t.line, `"${t.value}" is a body part only R6 characters have. ${R15}`));
  }
  return out;
}

/** Lines that turn a light's shadows on. */
export const shadowLines = (tokens: readonly LuauToken[]): number[] =>
  tokens
    .filter(
      (t, i) =>
        t.kind === 'ident' &&
        t.value === 'Shadows' &&
        tokens[i - 1]?.value === '.' &&
        tokens[i + 1]?.value === '=' &&
        tokens[i + 2]?.kind === 'ident' &&
        tokens[i + 2]!.value === 'true',
    )
    .map((t) => t.line);

/** What one file holds, whichever kind it is. */
interface Inside {
  problems: GameProblem[];
  lights: number;
  scripts: string[];
}

function inXml(file: string, xml: string): Inside {
  const problems: GameProblem[] = [];
  for (const m of xml.matchAll(/<token name="(GameSettingsAvatar|RigType)">(\d+)<\/token>/g)) {
    // 1 is R15 in both.
    if (m[2] === '1') continue;
    const line = xml.slice(0, m.index).split('\n').length;
    problems.push(
      error(
        file,
        line,
        m[1] === 'RigType'
          ? `A Humanoid in this file is an R6 rig. ${R15}`
          : `The avatar type in this file is ${m[2] === '0' ? 'R6' : 'Player Choice'}. ${R15}`,
      ),
    );
  }
  let lights = 0;
  // Each item with its own properties, up to the next one.
  const parts = xml.split(/<Item class="/).slice(1);
  const scripts: string[] = [];
  for (const part of parts) {
    const kind = /^\w+/.exec(part)?.[0] ?? '';
    if (LIGHTS.has(kind) && /<bool name="Shadows">\s*true\s*<\/bool>/.test(part)) lights++;
    if (!/^(?:Local|Module)?Script$/.test(kind)) continue;
    const from = part.indexOf('<ProtectedString name="Source">');
    if (from < 0) continue;
    const body = part.slice(from + '<ProtectedString name="Source">'.length);
    scripts.push(
      body.startsWith('<![CDATA[')
        ? body.slice('<![CDATA['.length).split(']]>')[0]!
        : body
            .split('</ProtectedString>')[0]!
            .replaceAll('&lt;', '<')
            .replaceAll('&gt;', '>')
            .replaceAll('&quot;', '"')
            .replaceAll('&apos;', "'")
            .replaceAll('&amp;', '&'),
    );
  }
  return { problems, lights, scripts };
}

function inJson(file: string, text: string): Inside {
  const out: Inside = { problems: [], lights: 0, scripts: [] };
  const visit = (node: unknown): void => {
    if (typeof node !== 'object' || node === null) return;
    if (Array.isArray(node)) return node.forEach(visit);
    const o = node as Record<string, unknown>;
    const kind = o.className ?? o.ClassName ?? o.$className;
    const has = (o.properties ?? o.Properties ?? o.$properties) as Record<string, unknown> | undefined;
    if (typeof kind === 'string' && LIGHTS.has(kind) && has?.Shadows === true) out.lights++;
    for (const [k, v] of Object.entries(o)) {
      // Rojo also takes { "Enum": 0 }.
      const value = typeof v === 'object' && v !== null && !Array.isArray(v) ? Object.values(v)[0] : v;
      if (k === 'RigType' && (value === 'R6' || value === 0))
        out.problems.push(error(file, null, `A Humanoid in this file is an R6 rig. ${R15}`));
      else if (k === 'GameSettingsAvatar' && ['R6', 'PlayerChoice', 0, 2].includes(value as string | number))
        out.problems.push(
          error(
            file,
            null,
            `This sets the avatar type to ${value === 'R6' || value === 0 ? 'R6' : 'Player Choice'}. ${R15}`,
          ),
        );
      else visit(v);
    }
  };
  visit(JSON.parse(text));
  return out;
}

const RANK = { high: 0, medium: 1, low: 2 } as const;
const count = (n: number, one: string) => `${n.toLocaleString('en-US')} ${one}${n === 1 ? '' : 's'}`;

/** Null when it was stopped. `all` has every problem; what was too big or in another form is among them. */
export async function preflight(dir: string, stopped: () => boolean = () => false): Promise<Reading | null> {
  const { files, cut } = await gameFiles(dir);
  if (stopped()) return null;
  // Its project file alone is no game yet.
  if (!files.some((f) => f !== PROJECT))
    return {
      state: 'blocked',
      summary: 'There are no scripts, models or places in this folder to read yet',
      problems: [],
    };
  const problems: GameProblem[] = [];
  const unread: GameProblem[] = [];
  const lights: { file: string; n: number; scripted: boolean }[] = [];
  const facts = new Map<string, FileFacts>();
  const advice: (AuditFinding & { inside: boolean })[] = [];
  let read = 0;
  const script = (file: string, source: string, inside: boolean): number => {
    const tokens = tokenizeLuau(source);
    // A line of a script inside another file is no line of that file.
    const where = (p: GameProblem): GameProblem =>
      inside ? { ...p, line: null, text: `In a script inside this file, line ${p.line}: ${p.text}` } : p;
    problems.push(...r6InLuau(file, tokens).map(where));
    const said = auditLuauText(file, source);
    advice.push(...said.findings.map((f) => ({ ...f, inside })));
    facts.set(inside ? `${file} ${facts.size}` : file, said);
    return shadowLines(tokens).length;
  };
  for (const file of files) {
    // One at a time, with room for everything else the app does between them.
    await breathe();
    if (stopped()) return null;
    const full = path.join(dir, file);
    try {
      const most = LUAU.test(file) || JSONS.test(file) ? TEXT_BYTES : PLACE_BYTES;
      if ((await stat(full)).size > most) {
        unread.push(warning(file, null, `Not read: it is over ${most / 1024 / 1024} MB.`));
        continue;
      }
      const bytes = await readFile(full);
      let scripted = 0;
      let inside: Inside | null = null;
      if (LUAU.test(file)) scripted = script(file, bytes.toString('utf8'), false);
      else if (BINARY.test(file)) {
        const said = inspectRobloxBinary(bytes);
        for (const s of said.scripts) scripted += script(file, s.source, true);
        if (said.unparsedReason) {
          unread.push(warning(file, null, `Not all of it was read: ${said.unparsedReason}`));
          continue;
        }
        unread.push(
          warning(
            file,
            null,
            'Only the scripts in it were read. Saved as .rbxlx or .rbxmx, its rigs and lights are too.',
          ),
        );
      } else {
        inside = XML.test(file) ? inXml(file, bytes.toString('utf8')) : inJson(file, bytes.toString('utf8'));
        problems.push(...inside.problems);
        for (const s of inside.scripts) scripted += script(file, s, true);
      }
      if (inside?.lights) lights.push({ file, n: inside.lights, scripted: false });
      if (scripted) lights.push({ file, n: scripted, scripted: true });
      read++;
    } catch (e) {
      unread.push(
        warning(
          file,
          null,
          `Not read: ${e instanceof SyntaxError ? "it isn't valid JSON" : e instanceof Error ? e.message.split(dir).join('.') : String(e)}.`,
        ),
      );
    }
  }
  const total = lights.reduce((n, l) => n + l.n, 0);
  if (total > SHADOW_LIGHTS)
    for (const l of lights.sort((a, b) => b.n - a.n))
      problems.push(
        error(
          l.file,
          null,
          `${count(l.n, l.scripted ? 'line' : 'light')} here ${l.scripted ? `turn${l.n === 1 ? 's' : ''} shadows on` : `cast${l.n === 1 ? 's' : ''} shadows`}, and the game has ${total} of a budget of ${SHADOW_LIGHTS}. Keep Shadows for the few lights that shape a scene.`,
        ),
      );
  const paid = paidRandomFindings(facts).map((f) => ({
    ...f,
    file: f.file.replace(/ \d+$/, ''),
    inside: / \d+$/.test(f.file),
  }));
  const looks = [...advice, ...paid]
    .sort(
      (a, b) => RANK[a.severity] - RANK[b.severity] || a.file.localeCompare(b.file) || (a.line ?? 0) - (b.line ?? 0),
    )
    .map((f) =>
      f.inside
        ? warning(f.file, null, `In a script inside this file, line ${f.line}: ${f.message} ${f.fix}`)
        : warning(f.file, f.line, `${f.message} ${f.fix}`),
    );
  if (cut)
    unread.unshift(
      warning(PROJECT, null, 'This folder has more files than Nightport goes through, so some were left out.'),
    );
  const left = unread.length ? `, ${count(unread.length, 'gap')} in what was read` : '';
  const all = [...problems, ...unread, ...looks];
  if (problems.length) return { state: 'failed', summary: `${count(problems.length, 'error')}${left}`, problems: all };
  if (!read) return { state: 'blocked', summary: 'None of the files here could be read to the end', problems: all };
  return {
    state: 'passed',
    summary: `${count(read, 'file')} read${looks.length ? `, ${count(looks.length, 'thing')} to look at` : ', nothing to look at'}${left}. Not played in Studio`,
    problems: all,
  };
}

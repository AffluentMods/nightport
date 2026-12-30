// What an engine wrote, read into problems with a file and a line. An exit code alone is never believed: Unreal's
// validation says 0 with errors in it, its test runner can end well with no test run, and Unity's says 0 or 2. So
// every check has to show that it did its work, or it didn't pass. Pure.
import path from 'node:path';
import { UNITY_IS_OPEN } from './plan';
import type { GameCheckId, GameCheckState, GameEngine, GameProblem } from '../shared/game';

export interface Reading {
  state: Extract<GameCheckState, 'passed' | 'failed' | 'blocked'>;
  summary: string;
  problems: GameProblem[];
  /** Tests: the full names of those that passed, and how many neither passed nor failed. */
  tests?: { passed: string[]; left: number };
}

export interface Ended {
  engine: GameEngine;
  check: GameCheckId;
  /** The game's folder: files are named from there. */
  dir: string;
  code: number | null;
  log: string;
  /** The engine's own report, when the check has one and it was written. */
  report: string | null;
}

const count = (n: number, one: string) => `${n.toLocaleString('en-US')} ${one}${n === 1 ? '' : 's'}`;
/** No problem is longer than this: some engines put a whole stack in one line. */
const LONG = 600;

const clip = (s: string) => (s.length > LONG ? `${s.slice(0, LONG)}...` : s).trim();

/**
 * The names in a test filter that none of these tests answers to, read as the engine reads them: anywhere in a name.
 * Unreal passes over case and spaces, Unity doesn't.
 */
export function unmatched(filter: string, tests: readonly string[], engine: GameEngine): string[] {
  const plain = (s: string) => (engine === 'unreal' ? s.replace(/\s+/g, '').toLowerCase() : s.trim());
  const all = tests.map(plain);
  return filter
    .split('+')
    .map((t) => t.trim())
    .filter((t) => {
      const start = /^StartsWith:/i.test(t);
      const name = plain(start ? t.slice('StartsWith:'.length) : t);
      return name !== '' && !all.some((x) => (start ? x.startsWith(name) : x.includes(name)));
    });
}

/** A file as the game's own people would name it, or the whole path when it is elsewhere. */
function own(dir: string, file: string): string {
  const win = /^[a-z]:[\\/]/i.test(file) || /^[a-z]:[\\/]/i.test(dir);
  const p = win ? path.win32 : path.posix;
  const full = p.normalize(file);
  const rel = p.relative(p.normalize(dir), full);
  return (p.isAbsolute(file) && (rel.startsWith('..') || p.isAbsolute(rel)) ? full : p.isAbsolute(file) ? rel : file)
    .replaceAll('\\', '/')
    .replace(/^\.\//, '');
}

/** Each problem once: a header's error comes back from every file that includes it. */
function once(all: GameProblem[]): GameProblem[] {
  const seen = new Set<string>();
  const kept = all.filter((p) => {
    const k = `${p.kind}|${p.file}|${p.line}|${p.text}`;
    return seen.has(k) ? false : (seen.add(k), true);
  });
  return [...kept.filter((p) => p.kind === 'error'), ...kept.filter((p) => p.kind === 'warning')];
}

const errorsIn = (p: GameProblem[]) => p.filter((x) => x.kind === 'error').length;

const failed = (summary: string, problems: GameProblem[] = []): Reading => ({ state: 'failed', summary, problems });
const blocked = (summary: string): Reading => ({ state: 'blocked', summary, problems: [] });
const passed = (summary: string, problems: GameProblem[] = []): Reading => ({ state: 'passed', summary, problems });

/** MSVC, Clang, UnrealHeaderTool and the linker, as UnrealBuildTool passes them on. */
export function compilerProblems(log: string, dir: string): GameProblem[] {
  const out: GameProblem[] = [];
  for (const line of log.split(/\r?\n/)) {
    // C:\Game\Source\A.cpp(12,5): error C2065: ...   or   C:\Game\Source\A.h(12): Error: ... (the header tool)
    let m =
      /^\s*(?:\d+>)?\s*((?:[A-Za-z]:)?[^:*?"<>|]+?)\((\d+)(?:[,:]\d+)?(?:-\d+(?:,\d+)?)?\)\s*:\s*(fatal error|error|warning)\s*:?\s*(.+)$/i.exec(
        line,
      );
    // /Game/Source/A.cpp:12:5: error: ...
    m ??= /^\s*(\/?[^:\s][^:]*):(\d+):\d+:\s*(fatal error|error|warning):\s*(.+)$/i.exec(line);
    if (m) {
      out.push({
        kind: /error/i.test(m[3]!) ? 'error' : 'warning',
        file: own(dir, m[1]!.trim()),
        line: Number(m[2]),
        text: clip(m[4]!),
      });
      continue;
    }
    m = /^\s*(\S+\.(?:cpp|obj|lib|o))\s*:\s*(?:fatal )?error\s+(LNK\d+:.+)$/i.exec(line);
    if (m) {
      out.push({ kind: 'error', file: null, line: null, text: clip(`${m[1]}: ${m[2]}`) });
      continue;
    }
    m = /^\s*(?:LINK|ld(?:\.lld)?|clang\+*)\s*:\s*(?:fatal )?error\s*:?\s*(.+)$/i.exec(line);
    if (m) out.push({ kind: 'error', file: null, line: null, text: clip(m[1]!) });
  }
  return once(out);
}

function unrealCompile(e: Ended): Reading {
  if (/Unable to build while Live Coding is active/i.test(e.log))
    return blocked(
      'The game is open in Unreal with Live Coding on. Close Unreal, or press Ctrl+Alt+F11 there, and check again.',
    );
  const problems = compilerProblems(e.log, e.dir);
  if (/LNK1104: cannot open file '[^']*\.(?:dll|pdb)'/i.test(e.log) && errorsIn(problems) <= 1)
    return blocked("The game is open in Unreal, so its files can't be replaced. Close Unreal and check again.");
  const n = errorsIn(problems);
  if (n) return failed(count(n, 'error'), problems);
  if (e.code !== 0 || !/^Result: Succeeded|^Target is up to date/m.test(e.log)) {
    // What the build tool says when nothing was compiled: a wrong target, a missing toolchain.
    const said = e.log
      .split(/\r?\n/)
      .filter((l) => /^(?:ERROR|Error|Unhandled exception|Exception)\b|could not be found|not (?:a )?valid/i.test(l))
      .slice(0, 5)
      .map((l): GameProblem => ({ kind: 'error', file: null, line: null, text: clip(l) }));
    return failed(said.length ? "The build didn't start" : `The build ended with code ${e.code ?? 'none'}`, said);
  }
  const w = problems.length;
  return passed(w ? `The code builds, with ${count(w, 'warning')}` : 'The code builds', problems);
}

/** The editor's own log: "[time][frame]LogBlueprint: Error: [AssetLog] C:\Game\Content\BP.uasset: [Compiler] text". */
function editorProblems(log: string, dir: string, ours: RegExp): GameProblem[] {
  const out: GameProblem[] = [];
  for (const l of log.split(/\r?\n/)) {
    const m = /^(?:\[[\d.:-]+\]\[\s*\d+\])?(\w+):\s*(Error|Warning|Fatal):\s*(.*)$/.exec(l);
    if (!m || !m[3]!.trim()) continue;
    const asset = /^\[AssetLog\]\s*((?:[A-Za-z]:)?[^:]+?\.(?:uasset|umap)):\s*(.*)$/.exec(m[3]!);
    const mine = asset !== null || ours.test(m[1]!);
    if (!mine) continue;
    out.push({
      kind: m[2] === 'Warning' ? 'warning' : 'error',
      file: asset ? own(dir, asset[1]!) : null,
      line: null,
      text: clip(asset ? asset[2]! : m[3]!),
    });
  }
  return once(out);
}

/** The editor stopped before it could say anything about the game. */
function editorEndedEarly(e: Ended): Reading | null {
  if (
    /The following modules are missing or built with a different engine version|could not be loaded because the .*module/i.test(
      e.log,
    )
  )
    return blocked("The game's code has to be built first. Run Compile, then this again.");
  const fatal =
    /(?:Fatal error!?|LogWindows: Error: (?:=== Critical error|appError called)[^\n]*)\s*\r?\n?(?:.*\r?\n){0,6}/.exec(
      e.log,
    );
  if (fatal || e.code === 3)
    return failed('Unreal crashed', [
      {
        kind: 'error',
        file: null,
        line: null,
        text: clip((fatal?.[0] ?? 'Unreal ended with a crash.').replace(/\s+/g, ' ')),
      },
    ]);
  return null;
}

function unrealBlueprints(e: Ended): Reading {
  const done =
    /Compiling Completed with (\d+) errors? and (\d+) warnings? and (\d+) blueprints? that failed to load/.exec(e.log);
  if (!done) return editorEndedEarly(e) ?? failed("Unreal didn't finish compiling the Blueprints");
  const problems = editorProblems(e.log, e.dir, /^Log(?:Blueprint|CompileAllBlueprintsCommandlet)$/);
  const [errors, warnings, lost] = done.slice(1).map(Number) as [number, number, number];
  const compiled = (e.log.match(/Loading and Compiling: '/g) ?? []).length;
  if (errors + lost)
    return failed(
      [errors ? count(errors, 'error') : '', lost ? `${count(lost, 'Blueprint')} didn't load` : '']
        .filter(Boolean)
        .join(', '),
      problems,
    );
  if (!compiled) return passed('This game has no Blueprints of its own');
  return passed(
    `${count(compiled, 'Blueprint')} compile${compiled === 1 ? 's' : ''}${warnings ? `, with ${count(warnings, 'warning')}` : ''}`,
    problems,
  );
}

function unrealData(e: Ended): Reading {
  const started = /Starting to validate (\d+) assets?/.exec(e.log);
  const finished = /Successfully finished running DataValidationCommandlet|^Execution of commandlet took/m.test(e.log);
  if (!started && !finished) return editorEndedEarly(e) ?? failed("Unreal didn't finish looking at the assets");
  const problems = editorProblems(e.log, e.dir, /^(?:AssetCheck|LogContentValidation|LogDataValidation)$/);
  const n = errorsIn(problems);
  if (n) return failed(`${count(n, 'asset problem')}`, problems);
  if (!finished) return editorEndedEarly(e) ?? failed("Unreal didn't finish looking at the assets", problems);
  if (e.code !== 0) return failed(`Unreal ended with code ${e.code ?? 'none'}`, problems);
  if (!started) return blocked("Unreal looked at no assets. The game's own log says why.");
  return passed(`${count(Number(started[1]), 'asset')} looked at, nothing wrong`, problems);
}

interface UnrealReport {
  succeeded?: number;
  succeededWithWarnings?: number;
  failed?: number;
  notRun?: number;
  inProcess?: number;
  tests?: {
    testDisplayName?: string;
    fullTestPath?: string;
    state?: string;
    entries?: { event?: { type?: string; message?: string }; filename?: string; lineNumber?: number }[];
  }[];
}

function unrealTests(e: Ended): Reading {
  let r: UnrealReport;
  try {
    r = JSON.parse((e.report ?? '').replace(/^\uFEFF/, '')) as UnrealReport;
  } catch {
    return (
      editorEndedEarly(e) ??
      failed('No test ran: Unreal wrote no report', editorProblems(e.log, e.dir, /^LogAutomation/))
    );
  }
  const ok = (r.succeeded ?? 0) + (r.succeededWithWarnings ?? 0);
  const bad = r.failed ?? 0;
  const cut = (r.notRun ?? 0) + (r.inProcess ?? 0);
  const problems: GameProblem[] = [];
  const good: string[] = [];
  for (const t of r.tests ?? []) {
    const name = t.fullTestPath || t.testDisplayName || 'A test';
    if (/^success/i.test(t.state ?? '')) {
      good.push(name);
      continue;
    }
    const said = (t.entries ?? []).filter((x) => x.event?.type === 'Error');
    if (!said.length)
      problems.push({ kind: 'error', file: null, line: null, text: clip(`${name}: ${t.state ?? 'did not finish'}`) });
    for (const x of said.slice(0, 5))
      problems.push({
        kind: 'error',
        file: x.filename ? own(e.dir, x.filename) : null,
        line: x.lineNumber && x.lineNumber > 0 ? x.lineNumber : null,
        text: clip(`${name}: ${x.event?.message ?? ''}`),
      });
  }
  if (bad || cut)
    return failed(
      [bad ? `${bad} of ${ok + bad + cut} tests failed` : '', cut ? `${count(cut, 'test')} didn't finish` : '']
        .filter(Boolean)
        .join(', '),
      once(problems),
    );
  if (!ok) return failed('No test matched, so nothing was tested');
  return {
    ...passed(`${count(ok, 'test')} passed`),
    tests: { passed: good, left: (r.tests ?? []).length - good.length },
  };
}

function unrealPackage(e: Ended): Reading {
  const problems = [
    ...compilerProblems(e.log, e.dir),
    ...editorProblems(
      e.log,
      e.dir,
      /^Log(?:Cook|Blueprint|AssetCheck|Packaging|LinkerLoad|SavePackage|UObjectGlobals)\w*$/,
    ),
  ];
  if (/BUILD SUCCESSFUL/.test(e.log) && e.code === 0) return passed('Packaged, in Saved/NightportPackage');
  // Nothing of the game was looked at: that says something about this PC, not about the game.
  const sdk = /SDK validation failed:[\s\S]{0,200}?Required version (r\d+[a-z]?)/.exec(e.log)?.[1];
  if (sdk)
    return blocked(
      `Unreal can't find the Android tools it needs. In Android Studio, open SDK Manager, SDK Tools, and add NDK ${sdk}`,
    );
  const why = /AutomationTool exiting with ExitCode=\d+ \((.+?)\)/.exec(e.log)?.[1];
  const said = [...e.log.matchAll(/^ERROR: (.+)$/gm)]
    .slice(0, 8)
    .map((m): GameProblem => ({ kind: 'error', file: null, line: null, text: clip(m[1]!) }));
  return failed(
    why && !why.startsWith('Success') && !/^\d+$/.test(why)
      ? `The package failed: ${why.replace(/^Error_/, '')}`
      : 'The package failed',
    once([...problems, ...said]),
  );
}

const UNITY_OPEN =
  /another Unity instance is running with this project open|Multiple Unity instances cannot open the same project/i;

function unityScripts(e: Ended): GameProblem[] {
  const out: GameProblem[] = [];
  for (const m of e.log.matchAll(/^(.+?\.cs)\((\d+),\d+\):\s*(error|warning)\s+(\w+:.+)$/gm))
    out.push({
      kind: m[3] === 'error' ? 'error' : 'warning',
      file: own(e.dir, m[1]!.trim()),
      line: Number(m[2]),
      text: clip(m[4]!),
    });
  return once(out);
}

function unityStopped(e: Ended): Reading | null {
  if (UNITY_OPEN.test(e.log)) return blocked(UNITY_IS_OPEN);
  if (
    /No valid Unity Editor license found|Unity has not been activated|com\.unity\.editor\.headless.*was not found/i.test(
      e.log,
    )
  )
    return blocked("Unity isn't signed in to a license on this computer. Open Unity Hub once and sign in.");
  return null;
}

function unityCompile(e: Ended): Reading {
  const stopped = unityStopped(e);
  if (stopped) return stopped;
  const problems = unityScripts(e);
  const n = errorsIn(problems);
  if (n) return failed(count(n, 'error'), problems);
  // Unity sometimes crashes on its way out, after its work is done.
  if (e.code !== 0 && !/^Shut down\.$/m.test(e.log))
    return failed(`Unity ended with code ${e.code ?? 'none'}`, problems);
  return passed(
    problems.length ? `The scripts compile, with ${count(problems.length, 'warning')}` : 'The scripts compile',
    problems,
  );
}

const unxml = (s: string) =>
  s
    .replace(/^<!\[CDATA\[|\]\]>$/g, '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Math.min(Number(n), 0x10ffff)))
    .replace(/&amp;/g, '&');

function unityTests(e: Ended): Reading {
  const stopped = unityStopped(e);
  if (stopped) return stopped;
  const problems = unityScripts(e);
  if (errorsIn(problems)) return failed(`The scripts don't compile: ${count(errorsIn(problems), 'error')}`, problems);
  const run = /<test-run\b([^>]*)>/.exec(e.report ?? '')?.[1];
  if (!run) return failed('No test ran: Unity wrote no report');
  const n = (name: string) => Number(new RegExp(`\\b${name}="(\\d+)"`).exec(run)?.[1] ?? 0);
  const bad: GameProblem[] = [];
  const good: string[] = [];
  for (const m of (e.report ?? '').matchAll(/<test-case\b((?:[^>"/]|"[^"]*")*)(?:\/>|>([\s\S]*?)<\/test-case>)/g)) {
    if (/\bresult="Passed"/.test(m[1]!)) good.push(unxml(/\bfullname="([^"]*)"/.exec(m[1]!)?.[1] ?? ''));
    if (!m[2] || !/\bresult="Failed"/.test(m[1]!)) continue;
    const name = unxml(/\bfullname="([^"]*)"/.exec(m[1]!)?.[1] ?? 'A test');
    const said = unxml(/<message>([\s\S]*?)<\/message>/.exec(m[2])?.[1]?.trim() ?? 'failed');
    const at = /\bin (.+?\.cs):(\d+)/.exec(
      unxml(/<stack-trace>([\s\S]*?)<\/stack-trace>/.exec(m[2])?.[1]?.trim() ?? ''),
    );
    bad.push({
      kind: 'error',
      file: at ? own(e.dir, at[1]!) : null,
      line: at ? Number(at[2]) : null,
      text: clip(`${name}: ${said.replace(/\s+/g, ' ').trim()}`),
    });
  }
  if (n('failed') || bad.length) return failed(`${n('failed') || bad.length} of ${n('total')} tests failed`, bad);
  if (!n('passed'))
    return blocked(`Unity found no ${e.check === 'playtests' ? 'play mode' : 'edit mode'} tests to run`);
  return {
    ...passed(`${count(n('passed'), 'test')} passed`),
    tests: { passed: good, left: Math.max(n('total') - n('passed'), n('skipped') + n('inconclusive')) },
  };
}

/** Godot says "SCRIPT ERROR: Parse Error: ..." and on the next line "at: GDScript::reload (res://player.gd:12)". */
function godotProblems(e: Ended): GameProblem[] {
  const out: GameProblem[] = [];
  const lines = e.log.replace(/\u001b\[[0-9;]*m/g, '').split(/\r?\n/);
  lines.forEach((l, i) => {
    const m = /^\s*(SCRIPT ERROR|USER ERROR|USER SCRIPT ERROR|ERROR|WARNING):\s*(.+)$/.exec(l);
    if (!m) return;
    const at = /\((res:\/\/.+?):(\d+)\)/.exec(lines[i + 1] ?? '');
    // The engine's own remarks (a driver, a missing import cache on the first run) aren't the game's.
    if (!at && !/res:\/\//.test(m[2]!)) return;
    // Said once more for each script whose errors stand above.
    if (/^Failed to load script .* with error "Parse error"/.test(m[2]!) && out.length) return;
    out.push({
      kind: m[1] === 'WARNING' ? 'warning' : 'error',
      file: at ? at[1]!.replace('res://', '') : (/res:\/\/([^\s'":]+)/.exec(m[2]!)?.[1] ?? null),
      line: at ? Number(at[2]) : null,
      text: clip(m[2]!),
    });
  });
  return once(out);
}

function godot(e: Ended): Reading {
  if (/no main scene defined/i.test(e.log))
    return blocked('This game has no main scene yet. Pick one in Godot, Project Settings.');
  const problems = godotProblems(e);
  const n = errorsIn(problems);
  if (n) return failed(count(n, 'error'), problems);
  if (e.code !== 0) return failed(`Godot ended with code ${e.code ?? 'none'}`, problems);
  if (e.check === 'start') return passed('Starts, with no errors', problems);
  const read = /^Nightport read (\d+) scripts/m.exec(e.log)?.[1];
  if (!read) return failed("Godot didn't get to the end of the scripts", problems);
  return passed(`${count(Number(read), 'script')} read, no errors`, problems);
}

/** What a finished check says. */
export function readCheck(e: Ended): Reading {
  // Its tools are read where they are run (electron/roblox/checks.ts): no other engine's words fit them.
  if (e.engine === 'roblox') return blocked('Nightport has no engine to ask about a Roblox game');
  if (e.engine === 'unreal') {
    if (e.check === 'compile') return unrealCompile(e);
    if (e.check === 'blueprints') return unrealBlueprints(e);
    if (e.check === 'data') return unrealData(e);
    if (e.check === 'tests') return unrealTests(e);
    return unrealPackage(e);
  }
  if (e.engine === 'unity') return e.check === 'compile' ? unityCompile(e) : unityTests(e);
  return godot(e);
}

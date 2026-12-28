// What engines write, read into problems. The Unreal lines are from real runs of 5.9 on a throwaway project.
import { describe, expect, it } from 'vitest';
import { type Ended, readCheck } from '../../electron/games/read';

const DIR = 'C:\\Games\\Probe';
const unreal = (check: Ended['check'], log: string, more: Partial<Ended> = {}) =>
  readCheck({ engine: 'unreal', check, dir: DIR, code: 0, log, report: null, ...more });

describe('Unreal: compile', () => {
  const BAD = `[1/4] Compile [x64] ProbeTests.cpp
C:\\Games\\Probe\\Source\\Probe\\ProbeTests.cpp(4,93): error C2065: 'Two': undeclared identifier
bool FProbeAddTest::RunTest(const FString& Parameters) { return true; }
C:\\Games\\Probe\\Source\\Probe\\ProbeTests.cpp(4,58): error C2661: 'FAutomationTestBase::TestEqual': no overloaded function takes 2 arguments
C:\\UE_5.9\\Engine\\Source\\Runtime\\Core\\Public\\Misc\\AutomationTest.h(2337,7): note: could be 'bool FAutomationTestBase::TestEqual'
Total time in Unreal Build Accelerator local executor: 3.14 seconds

Result: Failed (OtherCompilationError)
`;
  it('names each error by its file in the game and its line, notes left out', () => {
    const r = unreal('compile', BAD, { code: 6 });
    expect(r.state).toBe('failed');
    expect(r.summary).toBe('2 errors');
    expect(r.problems).toEqual([
      { kind: 'error', file: 'Source/Probe/ProbeTests.cpp', line: 4, text: "C2065: 'Two': undeclared identifier" },
      {
        kind: 'error',
        file: 'Source/Probe/ProbeTests.cpp',
        line: 4,
        text: "C2661: 'FAutomationTestBase::TestEqual': no overloaded function takes 2 arguments",
      },
    ]);
  });
  it('says the same error once, though many files include the header', () => {
    const line = "C:\\Games\\Probe\\Source\\Probe\\A.h(9): error C2143: syntax error: missing ';'\n";
    expect(unreal('compile', line.repeat(3), { code: 6 }).problems).toHaveLength(1);
  });
  it('reads the header tool and the linker', () => {
    const r = unreal(
      'compile',
      "C:\\Games\\Probe\\Source\\Probe\\A.h(12): Error: Unable to find 'class', 'delegate', 'enum', or 'struct' with name 'FNope'\nA.cpp.obj : error LNK2019: unresolved external symbol Foo\n",
      { code: 6 },
    );
    expect(r.problems.map((p) => [p.file, p.line, p.text.slice(0, 20)])).toEqual([
      ['Source/Probe/A.h', 12, "Unable to find 'clas"],
      [null, null, 'A.cpp.obj: LNK2019: '],
    ]);
  });
  it('passes only when the build tool says so', () => {
    expect(unreal('compile', 'Total time: 82 seconds\n\nResult: Succeeded\n')).toMatchObject({
      state: 'passed',
      summary: 'The code builds',
    });
    expect(unreal('compile', 'nothing of note\n').state).toBe('failed');
  });
  it('asks for the editor to be closed when it holds the build', () => {
    const r = unreal(
      'compile',
      'Unable to build while Live Coding is active. Exit the editor and game, or press Ctrl+Alt+F11 if iterating on code in the editor or game\nResult: Failed (OtherCompilationError)\n',
      { code: 6 },
    );
    expect(r.state).toBe('blocked');
    expect(r.summary).toContain('Close Unreal');
  });
});

describe('Unreal: Blueprints', () => {
  const at = '[2026.12.26-01.06.48:394][  0]';
  const done = (e: number, w: number, l: number) =>
    `${at}LogCompileAllBlueprintsCommandlet: Display: \n\n\n====\nCompiling Completed with ${e} errors and ${w} warnings and ${l} blueprints that failed to load.\n====\n`;
  const one = `${at}LogCompileAllBlueprintsCommandlet: Display: Loading and Compiling: '/Game/BP_Door.BP_Door'...\n`;

  it('counts what compiled', () => {
    expect(unreal('blueprints', one + one.replaceAll('Door', 'Key') + done(0, 0, 0))).toMatchObject({
      state: 'passed',
      summary: '2 Blueprints compile',
    });
  });
  it('fails with the compiler message and the asset', () => {
    const r = unreal(
      'blueprints',
      `${one}${at}LogBlueprint: Error: [AssetLog] C:\\Games\\Probe\\Content\\BP_Door.uasset: [Compiler] The property Lock was not found\n${done(1, 0, 0)}`,
      { code: 1 },
    );
    expect(r).toMatchObject({ state: 'failed', summary: '1 error' });
    expect(r.problems).toEqual([
      { kind: 'error', file: 'Content/BP_Door.uasset', line: null, text: '[Compiler] The property Lock was not found' },
    ]);
  });
  it('never passes a run that did not get to its end', () => {
    expect(unreal('blueprints', one).state).toBe('failed');
  });
  it('says to compile first when the modules are missing', () => {
    const r = unreal(
      'blueprints',
      'The following modules are missing or built with a different engine version:\n\n  Probe\n',
      { code: 1 },
    );
    expect(r.state).toBe('blocked');
  });
});

describe('Unreal: data validation', () => {
  const start =
    '[2026.12.26-01.07.23:143][  0]LogContentValidation: Display: Starting to validate 14 assets (0 associated objects such as actors)\n';
  const end = 'Execution of commandlet took:  2.55 seconds, PeakPhysMemoryMB=2284 MB, PeakVirtMemoryMB=2187 MB\n';
  it('fails on an asset error though the engine ends with 0', () => {
    const r = unreal(
      'data',
      `${start}[2026.12.26-01.07.23:150][  0]AssetCheck: Error: [AssetLog] C:\\Games\\Probe\\Content\\T_Rock.uasset: Texture is 8192 wide\n${end}`,
    );
    expect(r).toMatchObject({ state: 'failed', summary: '1 asset problem' });
    expect(r.problems[0]!.file).toBe('Content/T_Rock.uasset');
  });
  it('passes when nothing was found, and only at its end', () => {
    expect(unreal('data', start + end)).toMatchObject({
      state: 'passed',
      summary: '14 assets looked at, nothing wrong',
    });
    expect(unreal('data', start).state).toBe('failed');
    // An end that isn't a good one, and one that looked at nothing.
    expect(unreal('data', start + end, { code: 1 }).state).toBe('failed');
    expect(unreal('data', end).state).toBe('blocked');
  });
});

describe('Unreal: tests', () => {
  const report = (o: Record<string, unknown>) => `\uFEFF${JSON.stringify(o)}`;
  const bad = {
    testDisplayName: 'StaminaEmpties',
    fullTestPath: 'Probe.Player.StaminaEmpties',
    state: 'Fail',
    entries: [
      {
        event: { type: 'Error', message: "Expected 'stamina after a sprint' to be 0, but it was 35." },
        filename: 'C:\\Games\\Probe\\Source\\Probe\\ProbeTests.cpp',
        lineNumber: 6,
      },
    ],
  };
  it('names the failing test, its words and its line', () => {
    const r = unreal('tests', '', {
      code: 255,
      report: report({
        succeeded: 1,
        failed: 1,
        notRun: 0,
        tests: [{ fullTestPath: 'Probe.Math.Adds', state: 'Success' }, bad],
      }),
    });
    expect(r).toMatchObject({ state: 'failed', summary: '1 of 2 tests failed' });
    expect(r.problems).toEqual([
      {
        kind: 'error',
        file: 'Source/Probe/ProbeTests.cpp',
        line: 6,
        text: "Probe.Player.StaminaEmpties: Expected 'stamina after a sprint' to be 0, but it was 35.",
      },
    ]);
  });
  it('is no pass when no test ran or no report was written', () => {
    expect(unreal('tests', '', { report: report({ succeeded: 0, failed: 0, tests: [] }) }).state).toBe('failed');
    expect(unreal('tests', '').summary).toContain('No test ran');
  });
  it('counts the ones that passed', () => {
    expect(unreal('tests', '', { report: report({ succeeded: 3, succeededWithWarnings: 1, failed: 0 }) }).summary).toBe(
      '4 tests passed',
    );
  });
});

describe('Unreal: package', () => {
  // What 5.9 wrote with an SDK that nothing pointed at.
  const NO_SDK = `Creating makefile for Probe (no existing makefile)
Platform Android is not a valid platform to build. SDK validation failed:
  Sdk: not found. Required version r27c.

Result: Failed (OtherCompilationError)
AutomationTool exiting with ExitCode=6 (6)
BUILD FAILED
`;

  it('says which Android tools are missing, and blames nothing on the game', () => {
    expect(unreal('package', NO_SDK, { code: 6 })).toMatchObject({
      state: 'blocked',
      summary: expect.stringContaining('add NDK r27c') as string,
    });
  });

  it('never gives a bare number as the reason', () => {
    const r = unreal('package', 'AutomationTool exiting with ExitCode=6 (6)\nBUILD FAILED\n', { code: 6 });
    expect(r).toMatchObject({ state: 'failed', summary: 'The package failed' });
  });
});

describe('Unity', () => {
  const unity = (check: Ended['check'], log: string, more: Partial<Ended> = {}) =>
    readCheck({ engine: 'unity', check, dir: '/games/run', code: 0, log, report: null, ...more });
  it('reads script errors', () => {
    const r = unity(
      'compile',
      "Assets/Scripts/Player.cs(12,9): error CS0103: The name 'spd' does not exist in the current context\n",
      { code: 1 },
    );
    expect(r.problems).toEqual([
      {
        kind: 'error',
        file: 'Assets/Scripts/Player.cs',
        line: 12,
        text: "CS0103: The name 'spd' does not exist in the current context",
      },
    ]);
  });
  it('says the project is open elsewhere', () => {
    expect(
      unity('tests', 'It looks like another Unity instance is running with this project open.\n', { code: 1 }).state,
    ).toBe('blocked');
  });
  it('is not put off by a crash after the work was done, and does not call no tests a pass', () => {
    expect(unity('compile', 'Unloading\nShut down.\n', { code: 3221225477 }).state).toBe('passed');
    expect(unity('compile', 'Compiling\n', { code: 3221225477 }).state).toBe('failed');
    const none = '<test-run id="2" total="0" passed="0" failed="0"></test-run>';
    expect(unity('playtests', '', { report: none })).toMatchObject({ state: 'blocked' });
  });
  it('reads the NUnit report', () => {
    const report = `<?xml version="1.0"?><test-run id="2" testcasecount="2" result="Failed(Child)" total="2" passed="1" failed="1">
<test-case id="1" name="Adds" fullname="Play.Adds" result="Passed" />
<test-case id="2" name="Falls" fullname="Play.Falls" result="Failed"><failure><message><![CDATA[  Expected: 1
  But was:  2
]]></message><stack-trace><![CDATA[at Play.Falls () [0x00001] in /games/run/Assets/Tests/Play.cs:21
]]></stack-trace></failure></test-case></test-run>`;
    const r = unity('tests', '', { code: 2, report });
    expect(r.summary).toBe('1 of 2 tests failed');
    expect(r.problems[0]).toEqual({
      kind: 'error',
      file: 'Assets/Tests/Play.cs',
      line: 21,
      text: 'Play.Falls: Expected: 1 But was: 2',
    });
  });
});

describe('Godot', () => {
  const godot = (check: Ended['check'], log: string, code = 0) =>
    readCheck({ engine: 'godot', check, dir: '/games/hop', code, log, report: null });
  it('reads a script error and where it is, though Godot ends with 0', () => {
    const r = godot(
      'compile',
      'SCRIPT ERROR: Parse Error: Identifier "spd" not declared in the current scope.\n          at: GDScript::reload (res://player.gd:12)\nERROR: Failed to load script "res://player.gd" with error "Parse error".\n   at: load (modules/gdscript/gdscript.cpp:3041)\n',
    );
    expect(r.state).toBe('failed');
    expect(r.problems).toHaveLength(1);
    expect(r.problems[0]).toEqual({
      kind: 'error',
      file: 'player.gd',
      line: 12,
      text: 'Parse Error: Identifier "spd" not declared in the current scope.',
    });
  });
  it("leaves the engine's own remarks out", () => {
    expect(godot('start', 'ERROR: Unable to open the audio device\n   at: init (drivers/x.cpp:1)\n')).toMatchObject({
      state: 'passed',
      summary: 'Starts, with no errors',
    });
  });
});

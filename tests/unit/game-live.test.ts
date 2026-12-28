// The checks with the engines installed here, on a throwaway game: NIGHTPORT_LIVE_GAME=<its folder> runs this, and
// nothing else does. NIGHTPORT_LIVE_ENGINE names a program Nightport can't find by itself, NIGHTPORT_LIVE_OUT the
// file the results go to.
import { appendFileSync, mkdtempSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, it } from 'vitest';
import { realLook } from '../../electron/games/engines';
import { GameChecks } from '../../electron/games/runner';
import { runText } from '../../electron/games/tools';
import { runGit } from '../../electron/git';
import { findOnPath } from '../../electron/providers/find';
import { openDatabase } from '../../electron/store/db';
import { Store } from '../../electron/store/repo';

const game = process.env.NIGHTPORT_LIVE_GAME;
/** A first package for Android takes longer than the rest: NIGHTPORT_LIVE_MINUTES gives it that. */
const MINUTES = Number(process.env.NIGHTPORT_LIVE_MINUTES) || 30;
const say = (text: string) => appendFileSync(process.env.NIGHTPORT_LIVE_OUT ?? 'live.txt', `${text}\n`);

it.skipIf(!game)(
  'runs with the real engine',
  async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'np live-'));
    const db = openDatabase(path.join(dir, 'n.db'));
    const checks = new GameChecks({
      db,
      logs: path.join(dir, 'logs'),
      look: realLook((exe) => findOnPath(process.platform === 'win32' ? `${exe}.exe` : exe)),
      git: (cwd, args) => runGit(args, { cwd }),
      picked: () => process.env.NIGHTPORT_LIVE_ENGINE ?? null,
      testsOf: () => '',
      changed: () => undefined,
      ended: () => undefined,
      log: () => undefined,
    });
    const projectId = new Store(db).addProject(game!, 'Live').id;
    const info = await checks.info(game!);
    say(`${JSON.stringify(info, null, 1)}\n${dir}`);
    const run = await checks.start({
      projectId,
      chatId: null,
      dir: game!,
      copy: false,
      asked: 'me',
      ...(process.env.NIGHTPORT_LIVE_CHECKS ? { ids: process.env.NIGHTPORT_LIVE_CHECKS.split(',') as never } : {}),
    });
    const done = await checks.wait(run.id, MINUTES * 60_000);
    say(runText(done!));
    // Ends the engine too when it ran out of time.
    checks.dispose();
    db.close();
    expect(done!.endedAt).not.toBeNull();
  },
  (MINUTES + 1) * 60_000,
);

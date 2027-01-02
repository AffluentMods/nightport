// Opens a chat's working folder in a terminal (Phase 11.2, D7). Windows Terminal when it's there,
// otherwise a plain console window. Each is spawned directly with its arguments as an array, never
// through a shell (the ground rules), and nothing runs inside Nightport.
import { spawn as nodeSpawn, type ChildProcess, type SpawnOptions } from 'node:child_process';
import { cmdProgram } from './providers/find';
import { AS_IT_WAS } from './lying-programs';

type Spawn = (command: string, args: string[], options: SpawnOptions) => ChildProcess;

function launch(spawn: Spawn, command: string, args: string[], options: SpawnOptions): Promise<void> {
  return new Promise((resolve, reject) => {
    const env = { ...process.env, ...AS_IT_WAS };
    const child = spawn(command, args, { detached: true, stdio: 'ignore', windowsHide: false, env, ...options });
    child.once('error', reject);
    child.once('spawn', () => {
      child.unref();
      resolve();
    });
  });
}

export async function openTerminal(cwd: string, spawn: Spawn = nodeSpawn): Promise<'windows-terminal' | 'console'> {
  // wt.exe splits its command line at ";" (its separator between commands), even inside a path,
  // so a folder whose path has one opens in the plain console, which takes the folder as cwd.
  if (cwd.includes(';')) {
    await launch(spawn, cmdProgram(), [], { cwd });
    return 'console';
  }
  try {
    await launch(spawn, 'wt.exe', ['-d', cwd], {});
    return 'windows-terminal';
  } catch {
    // No Windows Terminal: a console in that folder (detached, so it gets a window of its own).
    await launch(spawn, cmdProgram(), [], { cwd });
    return 'console';
  }
}

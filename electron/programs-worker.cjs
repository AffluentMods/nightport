// Starts the short programs programs.ts hands over and sends back what they said, in a thread of its own.
'use strict';
const { execFile } = require('node:child_process');
const os = require('node:os');
const { parentPort, workerData } = require('node:worker_threads');

// What both threads look at (programs.ts): the last job begun with, who starts a program now, whether the window's
// thread waits to.
const { shared } = workerData;
const [BEGUN, STARTING, WAITS] = [0, 1, 2];
const [NOBODY, HERE, THERE] = [0, 1, 2];
/** How long a start of the other thread is waited for at most. */
const TURN_MS = 10_000;

/** Waits until no program is being started by the window's thread, nor about to be (takeTurns); false: not in time. */
function turn() {
  if (process.platform !== 'win32') return false;
  const until = performance.now() + TURN_MS;
  for (let left = TURN_MS; left > 0; left = until - performance.now()) {
    if (Atomics.load(shared, WAITS)) Atomics.wait(shared, WAITS, 1, left);
    else if (Atomics.compareExchange(shared, STARTING, NOBODY, THERE) === NOBODY) return true;
    else Atomics.wait(shared, STARTING, HERE, left);
  }
  return false;
}

/** An error as plain facts: sent as it is, it would lose its code. */
const facts = (e) => (e instanceof Error ? { ...e, name: e.name, message: e.message } : { message: String(e) });

parentPort.on('message', ({ n, file, args, options, input, nice }) => {
  const mine = turn();
  // From here on it may have done something.
  Atomics.store(shared, BEGUN, n);
  try {
    const child = execFile(file, args, options, (error, stdout, stderr) => {
      const answer = { n, error: error && facts(error), stdout, stderr };
      if (typeof stdout === 'string') return parentPort.postMessage(answer);
      // A copy of its own, handed over whole: a small Buffer shares its memory with others.
      const bytes = new Uint8Array(stdout);
      parentPort.postMessage({ ...answer, stdout: bytes, stderr: stderr.toString('utf8') }, [bytes.buffer]);
    });
    if (input !== undefined) {
      // One that ends before it read all of it says why itself.
      child.stdin?.on('error', () => undefined);
      child.stdin?.end(input);
    }
    if (nice && child.pid)
      try {
        os.setPriority(child.pid, nice);
      } catch {
        // Gone already: nothing to lower.
      }
  } catch (e) {
    parentPort.postMessage({ n, refused: facts(e) });
  } finally {
    if (mine) {
      Atomics.store(shared, STARTING, NOBODY);
      Atomics.notify(shared, STARTING);
    }
  }
});

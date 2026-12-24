// Writes the small files small-files.ts hands over, one after the other, in a thread of its own.
// The same as writtenHere there.
'use strict';
const { parentPort, workerData } = require('node:worker_threads');
const fs = require('node:fs');
const path = require('node:path');

const { done } = workerData;

function withFolder(file, write) {
  try {
    write();
  } catch (e) {
    if (e.code !== 'ENOENT') throw e;
    fs.mkdirSync(path.dirname(file));
    write();
  }
}

function append({ file, text, max, aside }) {
  try {
    if (fs.statSync(file).size >= max) {
      for (let i = aside.length - 1; i > 0; i--) if (fs.existsSync(aside[i - 1])) fs.renameSync(aside[i - 1], aside[i]);
      fs.renameSync(file, aside[0]);
    }
  } catch {
    // No such file yet, or somebody has it open: it gets longer then.
  }
  withFolder(file, () => fs.appendFileSync(file, text));
}

function saysAlready(file, text) {
  try {
    return fs.readFileSync(file, 'utf8') === text;
  } catch {
    return false;
  }
}

function writeAtomic(file, text) {
  fs.writeFileSync(`${file}.tmp`, text);
  fs.renameSync(`${file}.tmp`, file);
}

function replace({ file, text, note }) {
  if (!note) writeAtomic(file, text);
  else if (!saysAlready(file, text)) withFolder(file, () => writeAtomic(file, text));
}

parentPort.on('message', (job) => {
  let error = null;
  try {
    if (job.aside) append(job);
    else replace(job);
  } catch (e) {
    error = e instanceof Error ? e.message : String(e);
  }
  if (!job.aside) parentPort.postMessage({ n: job.n, error });
  // Only now: whoever waits for it may move the folder right away.
  Atomics.store(done, 0, job.n);
  Atomics.notify(done, 0);
});

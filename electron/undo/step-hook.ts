// What ChatGPT's program (Codex) runs before a step that changes files, and waits for: it tells Nightport over its
// pipe which step comes, so that undo has a copy. Runs under the person's own Node, outside the archive. It never
// keeps a step back and says nothing: whatever goes wrong here, the step goes on, and Nightport sees that nobody
// asked (codex-hook.ts).
import { crewRequest } from '../chat/crew-bridge';
import { BEFORE_STEP, STEP_KEY, STEP_PIPE } from './step-names';
import { hookSteps } from './steps';

/** Longer than Nightport itself waits for a copy (15 seconds), and shorter than Codex waits for this (20). */
const WAIT_MS = 18_000;

async function main(): Promise<void> {
  const { [STEP_PIPE]: pipe, [STEP_KEY]: key } = process.env;
  if (!pipe || !key) return;
  const parts: Buffer[] = [];
  for await (const part of process.stdin) parts.push(part as Buffer);
  const steps = hookSteps(JSON.parse(Buffer.concat(parts).toString('utf8')) as unknown);
  await Promise.all(steps.map((step) => crewRequest(pipe, key, BEFORE_STEP, step, WAIT_MS)));
}

main()
  .catch(() => undefined)
  .finally(() => process.exit(0));

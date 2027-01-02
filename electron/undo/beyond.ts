// What no undo can take back of a chat's steps: what it sent, and what its commands did outside the folder. Only said
// where the step itself shows it; for the rest there is one sentence that says what undo can't see.
import { commandOf, riskOf, toolAsks } from '../shared/risk';

export interface Step {
  tool: string;
  input: unknown;
  /** Null: it never said how it ended. */
  ok: boolean | null;
}

const SENT = "Something was sent or published. Undo can't call it back.";
const ONLINE = 'This changed something online. Undo only covers files on this computer.';
const PC = "This changed the computer, not a file in this folder. Undo can't put it back.";
const OUTSIDE = "Commands ran that could also have changed things outside this folder. Undo can't see those.";

/** Commands that only look. Anything joined to them, or written to a file, makes them not count as that. */
const LOOKS =
  /^\s*(?:ls|dir|pwd|cat|type|head|tail|wc|rg|grep|findstr|which|where|git (?:status|log|diff|show|branch)|Get-ChildItem|Get-Content|Select-String)\b[^|&;<>`$(){}\n]*$/i;

export function beyondUndo(steps: readonly Step[]): string[] {
  const said = new Set<string>();
  for (const { tool, input, ok } of steps) {
    const command = commandOf(input);
    if (command.trim()) {
      const label = riskOf(input)?.label;
      if (ok !== false && label === 'Publishes or uploads') said.add(SENT);
      if (ok !== false && (label === 'Installs software' || label === 'Changes this computer')) said.add(PC);
      if (!LOOKS.test(command)) said.add(OUTSIDE);
    } else if (ok !== false && !/^mcp__(?:switchboard|browser)__/.test(tool) && toolAsks(tool, input)) said.add(ONLINE);
  }
  return [SENT, ONLINE, PC, OUTSIDE].filter((x) => said.has(x));
}

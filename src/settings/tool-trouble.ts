// A tool that doesn't start: what happened and what to do, in one or two plain sentences. What the computer said goes
// under a fold.
import type { McpProbeResult } from '../../electron/shared/mcp';

const LOCAL = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])([:/]|$)/i;

export function toolTrouble(result: Pick<McpProbeResult, 'why' | 'needsAuth'> | null, url?: string | null): string {
  const local = !url;
  switch (result?.needsAuth ? 'refused' : result?.why) {
    case 'missing':
      return "That program is not on this computer. Look on the tool's page for what to install first.";
    case 'stopped':
      return "The program started and stopped right away. Mostly something is missing in the line you copied, such as a key. Compare it with the tool's page.";
    case 'late':
      return local
        ? 'The program started, but did not answer in time. Try again: the first time it may still be downloading.'
        : 'The address did not answer in time. Try again in a moment.';
    case 'nobody':
      return url && LOCAL.test(url)
        ? 'Nobody answers at this address. Start the program it belongs to on this computer, then try again.'
        : 'Nobody answers at this address. Look for a typing mistake, and whether you are on the internet.';
    case 'refused':
      return 'It said no. It wants a key or a sign-in, or the key you gave is not right.';
    default:
      return local
        ? "The program did not answer like a tool. Compare the line with the tool's page."
        : "Something answers at this address, but not a tool. Copy the address from the tool's page again.";
  }
}

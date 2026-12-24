// What Get started's Next steps can see is already connected, so it says "Connected" instead of
// asking me to turn on something that is on: my servers in Tools and MCP (an enabled Roblox Studio
// or Blender server; a Tripo or ElevenLabs server signed in through the browser) and the keys saved
// in Create Studio. Matches servers by name, since I name them. No React.
import type { McpServerView } from '../../electron/shared/mcp';
import type { CreativeTool, NextStep } from './recommend';

export interface LiveTools {
  servers: Pick<McpServerView, 'name' | 'enabled' | 'transport' | 'secretNames' | 'oauthSignedIn' | 'oauthExpired'>[];
  /** Create Studio providers with a key saved ('tripo3d', 'meshy', 'elevenlabs'). */
  createKeys: string[];
}

export const NO_LIVE_TOOLS: LiveTools = { servers: [], createKeys: [] };

export type Connection = 'connected' | 'oauth' | null;

const SERVER_NAME: Record<CreativeTool, RegExp> = {
  'roblox-studio': /roblox/i,
  blender: /blender/i,
  tripo: /tripo/i,
  meshy: /meshy/i,
  elevenlabs: /eleven/i,
};

const CREATE_KEY: Partial<Record<CreativeTool, string>> = {
  tripo: 'tripo3d',
  meshy: 'meshy',
  elevenlabs: 'elevenlabs',
};

export const TOOL_NAMES: Record<CreativeTool, string> = {
  'roblox-studio': 'Roblox Studio',
  blender: 'Blender',
  tripo: 'Tripo3D',
  meshy: 'Meshy',
  elevenlabs: 'ElevenLabs',
};

/** How a tool is connected now: through a browser sign-in, some other way, or not at all. */
export function toolConnection(tool: CreativeTool, live: LiveTools): Connection {
  let found: Connection = null;
  for (const s of live.servers) {
    if (!s.enabled || !SERVER_NAME[tool].test(s.name)) continue;
    if (s.oauthSignedIn && !s.oauthExpired) return 'oauth';
    // A local tool server (Roblox Studio, Blender) is there once it's on; a remote one needs its
    // sign-in or a key in its headers.
    if (tool === 'roblox-studio' || tool === 'blender' || s.transport === 'stdio' || s.secretNames.length > 0)
      found = 'connected';
  }
  if (found) return found;
  const key = CREATE_KEY[tool];
  return key && live.createKeys.includes(key) ? 'connected' : null;
}

export const connectionWords = (c: Exclude<Connection, null>): string =>
  c === 'oauth' ? 'Connected (OAuth)' : 'Connected';

export interface StepStatus {
  /** Every tool this step is about is connected: show the badges, not the button. */
  done: boolean;
  /** The tools that are connected, with how. */
  connected: { tool: CreativeTool; name: string; words: string }[];
  /** The text to show: the step's own, or one naming only what's left. */
  text: string;
}

/** A next step's tools, as they are now. Steps about no tool come back as they were. */
export function stepStatus(step: NextStep, creative: readonly CreativeTool[], live: LiveTools): StepStatus {
  const tools: CreativeTool[] =
    step.key === 'roblox'
      ? ['roblox-studio']
      : step.key === 'blender'
        ? ['blender']
        : step.key === 'create'
          ? creative.filter((c) => c === 'tripo' || c === 'meshy' || c === 'elevenlabs')
          : [];
  if (tools.length === 0) return { done: false, connected: [], text: step.text };
  const connected: StepStatus['connected'] = [];
  const left: CreativeTool[] = [];
  for (const t of tools) {
    const c = toolConnection(t, live);
    if (c) connected.push({ tool: t, name: TOOL_NAMES[t], words: connectionWords(c) });
    else left.push(t);
  }
  const done = left.length === 0;
  let text = step.text;
  if (done) {
    text =
      step.key === 'roblox'
        ? "Roblox Studio's MCP server is on, so your models can read and test your place."
        : step.key === 'blender'
          ? "Blender's MCP server is on, so a chat can build and export models."
          : 'Your creative services are connected. Every job asks before it spends.';
  } else if (step.key === 'create' && connected.length > 0) {
    const names = left.map((t) => TOOL_NAMES[t]);
    text = `Add your ${names.join(' and ')} key in Assets, Create. Every job asks before it spends.`;
  }
  return { done, connected, text };
}

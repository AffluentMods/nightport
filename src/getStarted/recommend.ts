// Get Started: from what I already have (plans, keys, a local model, tools, what I work on) to a
// recommended setup: who does which kind of work, and the model order Nightport uses for each
// kind of task. Pure and config-driven so another app on the same core can reuse it with its
// own preset. No React, no Electron.
import { PROVIDER_NAMES, type ModelRef, type ProviderId, type TaskDomain } from '../../electron/shared/types';

export type ClaudePlan = 'none' | 'pro' | 'max' | 'ultra' | 'team';
export type CreativeTool = 'tripo' | 'elevenlabs' | 'meshy' | 'blender' | 'roblox-studio';
export type Focus = 'phone-app' | 'website' | 'software' | 'mobile-games' | 'roblox' | 'research';

/** What the person told Get Started, plus what it found on this computer. */
export interface Inventory {
  claudePlan: ClaudePlan;
  /** Claude Code installed and signed in. */
  claudeCli: boolean;
  /** An Anthropic API key saved in Connections. */
  claudeKey: boolean;
  /** A ChatGPT plan used through the Codex CLI, installed and signed in. */
  codexCli: boolean;
  openaiKey: boolean;
  /** Gemini through Google's Antigravity CLI, installed and signed in. */
  geminiCli: boolean;
  geminiKey: boolean;
  /** Models on the local Ollama server; empty when none was found. */
  ollamaModels: string[];
  openRouter: boolean;
  creative: CreativeTool[];
  focus: Focus[];
}

export const EMPTY_INVENTORY: Inventory = {
  claudePlan: 'none',
  claudeCli: false,
  claudeKey: false,
  codexCli: false,
  openaiKey: false,
  geminiCli: false,
  geminiKey: false,
  ollamaModels: [],
  openRouter: false,
  creative: [],
  focus: [],
};

/** The app the wizard runs in. Nightport passes the default; another app on this core passes its own preset. */
export interface OnboardingConfig {
  appName: string;
  /** Adds the Roblox steps (Studio's MCP server, the Asset Vault) whatever the focus. */
  robloxMode: boolean;
}

export const NIGHTPORT_ONBOARDING: OnboardingConfig = { appName: 'Nightport', robloxMode: false };

/**
 * The monthly Claude API credits a plan includes (Anthropic's help article "Monthly API credits for
 * Max, Ultra, and Team plans", read 12 Dec 2026). Free, Pro and Enterprise get none.
 */
export const CLAUDE_API_CREDITS: Partial<Record<ClaudePlan, string>> = {
  max: '$100 a month',
  ultra: '$200 a month',
  team: '$20 a Standard seat or $100 a Premium seat each month, pooled up to $500',
};

export interface RoleCard {
  key: 'builder' | 'research' | 'review' | 'routine';
  title: string;
  /** Who does it, as the person reads it: "Claude", "Codex", "Ollama (qwen3:14b)". */
  who: string;
  provider: ProviderId;
  why: string;
}

export interface NextStep {
  key: string;
  text: string;
  /** Where the button goes. */
  target: 'connections' | 'voice' | 'tools' | 'create' | 'assets' | 'notes';
  action: string;
}

export interface Recommendation {
  /** Empty when nothing can answer yet: the person needs a plan, a key or a local model first. */
  roles: RoleCard[];
  /** The model order for each kind of task, best first; only providers that can answer. */
  matrix: Partial<Record<TaskDomain, ModelRef[]>>;
  /** Set for a plan that includes API credits and no Anthropic key saved yet. */
  creditsTip: string | null;
  steps: NextStep[];
  /** One plain sentence about the shape of the setup. */
  summary: string;
}

const NAMES: Record<ProviderId, string> = {
  claude: 'Claude',
  'claude-api': 'Claude (API key)',
  codex: PROVIDER_NAMES.codex,
  gemini: 'Gemini',
  ollama: 'Ollama',
  api: 'API profile',
};

/** Best first, for each kind of task, before anything is filtered out. */
const PREFERENCE: Record<TaskDomain, ProviderId[]> = {
  coding: ['claude', 'codex', 'claude-api', 'gemini', 'ollama'],
  architecture: ['claude', 'gemini', 'claude-api', 'codex'],
  ui_vision: ['gemini', 'claude', 'claude-api', 'codex'],
  art_3d: ['gemini', 'claude', 'claude-api', 'codex'],
  audio: ['gemini', 'claude', 'claude-api', 'codex'],
  playtest: ['gemini', 'claude', 'codex', 'claude-api'],
  security_review: ['codex', 'claude', 'gemini', 'claude-api'],
  boilerplate: ['ollama', 'codex', 'gemini', 'claude-api', 'claude'],
};

/** The providers that can answer right now, from what was found and picked. */
export function availableProviders(inv: Inventory): ProviderId[] {
  const out: ProviderId[] = [];
  if (inv.claudeCli) out.push('claude');
  if (inv.claudeKey) out.push('claude-api');
  if (inv.codexCli) out.push('codex');
  if (inv.geminiCli) out.push('gemini');
  if (inv.ollamaModels.length > 0) out.push('ollama');
  return out;
}

function refFor(p: ProviderId, inv: Inventory): ModelRef {
  return p === 'ollama' ? { provider: p, model: inv.ollamaModels[0] ?? null } : { provider: p, model: null };
}

function whoFor(p: ProviderId, inv: Inventory): string {
  return p === 'ollama' && inv.ollamaModels[0] ? `Ollama (${inv.ollamaModels[0]})` : NAMES[p];
}

export function recommend(inv: Inventory, config: OnboardingConfig = NIGHTPORT_ONBOARDING): Recommendation {
  const have = availableProviders(inv);
  const matrix: Partial<Record<TaskDomain, ModelRef[]>> = {};
  for (const [domain, prefs] of Object.entries(PREFERENCE) as [TaskDomain, ProviderId[]][]) {
    const ranking = prefs.filter((p) => have.includes(p)).map((p) => refFor(p, inv));
    if (ranking.length) matrix[domain] = ranking;
  }
  const first = (d: TaskDomain) => matrix[d]?.[0]?.provider ?? null;

  const roles: RoleCard[] = [];
  const builder = first('coding');
  if (builder) {
    roles.push({
      key: 'builder',
      title: 'Main builder',
      who: whoFor(builder, inv),
      provider: builder,
      why: 'Plans the work and writes most of the code.',
    });
  }
  const research = first('ui_vision');
  if (research && (research !== builder || have.length === 1)) {
    roles.push({
      key: 'research',
      title: 'Research and screenshots',
      who: whoFor(research, inv),
      provider: research,
      why: 'Reads long docs and big repos, and checks screenshots and recordings.',
    });
  }
  // Reviews go to a different model family than the builder's when there is one.
  const reviewer = matrix.security_review?.find((r) => r.provider !== builder)?.provider ?? first('security_review');
  if (reviewer) {
    roles.push({
      key: 'review',
      title: 'Tests and second opinions',
      who: whoFor(reviewer, inv),
      provider: reviewer,
      why:
        reviewer === builder
          ? 'Writes tests and reviews changes. Add a second model later for a fresh pair of eyes.'
          : "Writes tests and reviews the builder's changes with a fresh pair of eyes.",
    });
  }
  const routine = first('boilerplate');
  if (routine === 'ollama') {
    roles.push({
      key: 'routine',
      title: 'Routine work for free',
      who: whoFor('ollama', inv),
      provider: 'ollama',
      why: 'Small fixes, config tables and tidying notes on this computer, with no plan usage.',
    });
  }

  const credits = CLAUDE_API_CREDITS[inv.claudePlan];
  const creditsTip = credits && !inv.claudeKey ? credits : null;

  const steps: NextStep[] = [];
  if (have.length === 0) {
    steps.push({
      key: 'connect',
      text: 'Nothing can answer yet. Sign in to Claude, ChatGPT or Gemini, add an API key, or start Ollama.',
      target: 'connections',
      action: 'Open Connections',
    });
  }
  if ((inv.openaiKey || inv.geminiKey || inv.openRouter) && have.length > 0) {
    steps.push({
      key: 'profiles',
      text: 'Your API keys work as profiles: pick one when you start a chat, or put them in a crew.',
      target: 'connections',
      action: 'Open Connections',
    });
  }
  const roblox = config.robloxMode || inv.focus.includes('roblox') || inv.creative.includes('roblox-studio');
  if (roblox) {
    steps.push({
      key: 'roblox',
      text: "Turn on Roblox Studio's built-in MCP server so your models can read and test your place.",
      target: 'tools',
      action: 'Open Extra tools',
    });
  }
  if (inv.creative.some((c) => c === 'tripo' || c === 'meshy' || c === 'elevenlabs')) {
    steps.push({
      key: 'create',
      text: 'Add your Tripo3D, Meshy or ElevenLabs key in Assets, Make. Every job asks before it spends.',
      target: 'create',
      action: 'Open Make',
    });
  }
  if (inv.creative.includes('blender')) {
    steps.push({
      key: 'blender',
      text: "Add Blender's MCP server so a chat can build and export models.",
      target: 'tools',
      action: 'Open Extra tools',
    });
  }
  if (roblox || inv.focus.includes('mobile-games') || inv.creative.length > 0) {
    steps.push({
      key: 'assets',
      text: 'Drop your art and 3D models into Assets so every chat can find them.',
      target: 'assets',
      action: 'Open Assets',
    });
  }
  if (inv.focus.includes('research')) {
    steps.push({
      key: 'notes',
      text: 'Your notes live in the vault. Write one in Nightport or open the folder in Obsidian.',
      target: 'notes',
      action: 'Open notes',
    });
  }

  let summary: string;
  if (have.length === 0) summary = `${config.appName} needs one model that can answer before it can recommend a setup.`;
  else if (have.length === 1)
    summary = `Everything goes to ${whoFor(have[0]!, inv)} for now. Add a second model any time and run this again.`;
  else
    summary = `${have.length} models share the work: each kind of task goes to the one that suits it, and reviews go to a different model than the builder.`;

  return { roles, matrix, creditsTip, steps, summary };
}

/** The prompt to paste into another AI so it can walk the person through setup or do it with them. */
export function setupPrompt(opts: {
  inv: Inventory | null;
  connectCommand: string;
  clientName: string;
  config?: OnboardingConfig;
}): string {
  const app = (opts.config ?? NIGHTPORT_ONBOARDING).appName;
  const stack = opts.inv ? describeInventory(opts.inv) : null;
  return [
    `Help me set up ${app}, a desktop app that runs my AI chats side by side on my computer.`,
    '',
    stack
      ? `What I have: ${stack}.`
      : 'First ask me which AI plans, API keys and tools I have, and what I mostly work on.',
    '',
    `1. Connect yourself to ${app}'s local tools (they stay on this computer). ${opts.clientName === 'other' ? 'Add this to your MCP settings' : 'Run this'}:`,
    opts.connectCommand,
    'If you cannot run it, tell me exactly what to paste and where.',
    '',
    `2. Call get_setup_state to see what ${app} already has.`,
    '',
    `3. Suggest a setup that fits what I have: who builds, who researches, who reviews, and what can run free on a local model. Explain it in plain words and wait for my OK.`,
    '',
    `4. When I agree, call propose_setup with the profiles, crew and project folders. ${app} shows me every change and nothing happens until I press Approve there.`,
    '',
    `Never ask me for an API key or password, and never put one in a tool call. I type keys into ${app} myself, in Settings, Your AIs. If the tools are not available, guide me step by step through ${app}'s Get Started screen instead.`,
  ].join('\n');
}

const PLAN_NAMES: Record<ClaudePlan, string> = {
  none: '',
  pro: 'Claude Pro',
  max: 'Claude Max',
  ultra: 'Claude Ultra',
  team: 'Claude Team',
};

export function describeInventory(inv: Inventory): string {
  const parts: string[] = [];
  if (inv.claudePlan !== 'none') parts.push(PLAN_NAMES[inv.claudePlan]);
  if (inv.claudeCli) parts.push('Claude Code signed in');
  if (inv.claudeKey) parts.push('an Anthropic API key');
  if (inv.codexCli) parts.push('ChatGPT with the Codex CLI');
  if (inv.openaiKey) parts.push('an OpenAI API key');
  if (inv.geminiCli) parts.push('Gemini through Antigravity');
  if (inv.geminiKey) parts.push('a Gemini API key');
  if (inv.ollamaModels.length) parts.push(`Ollama with ${inv.ollamaModels.slice(0, 4).join(', ')}`);
  if (inv.openRouter) parts.push('OpenRouter');
  const tools: Record<CreativeTool, string> = {
    tripo: 'Tripo3D',
    elevenlabs: 'ElevenLabs',
    meshy: 'Meshy',
    blender: 'Blender',
    'roblox-studio': 'Roblox Studio',
  };
  if (inv.creative.length) parts.push(`tools: ${inv.creative.map((c) => tools[c]).join(', ')}`);
  const focus: Record<Focus, string> = {
    'phone-app': 'phone apps',
    website: 'websites and web apps',
    software: 'programs and tools',
    'mobile-games': 'games',
    roblox: 'Roblox games',
    research: 'research and notes',
  };
  if (inv.focus.length) parts.push(`mostly ${inv.focus.map((f) => focus[f]).join(' and ')}`);
  return parts.length ? parts.join('; ') : 'nothing set up yet';
}

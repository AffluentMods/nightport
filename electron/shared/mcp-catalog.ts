// Verified directory of public MCP servers offered in Settings (Tool servers / Plugins) and
// searchable by Ask Nightport. Nightport never downloads, starts, or connects to any entry until
// the user explicitly approves or tests it. No Node or Electron imports.
import type { McpTransport } from './mcp';

export const MCP_PLUGIN_CATEGORIES = ['3d_audio', 'engines', 'cloud', 'code_docs', 'design_team'] as const;
export type McpPluginCategory = (typeof MCP_PLUGIN_CATEGORIES)[number];

export const MCP_PLUGIN_CATEGORY_LABELS: Record<McpPluginCategory, string> = {
  '3d_audio': '3D and audio',
  engines: 'Game engines',
  cloud: 'Cloud and deploy',
  code_docs: 'Code and docs',
  design_team: 'Design and team',
};

export type McpPluginAuth = 'oauth' | 'api_key' | 'none' | 'local_bridge';
export type McpPluginMaintainer = 'official' | 'community';

export interface McpPluginEntry {
  /** Saved server name (matches MCP_NAME). */
  name: string;
  title: string;
  category: McpPluginCategory;
  maintainer: McpPluginMaintainer;
  auth: McpPluginAuth;
  /** What it does and what it needs, in a sentence or two. */
  blurb: string;
  /** Plain-English summary of what this server lets chats do. */
  canDo: readonly string[];
  /** Plain-English limits, credit warnings, and what it cannot do. */
  cannotDo: readonly string[];
  /** Official setup page or repository URL. */
  /** When its key doesn't go in Nightport: where it goes instead, said in the key step. */
  keyElsewhere?: string;
  setupUrl: string;
  /** Short readable site label for the link. */
  setupSite: string;
  /** Prerequisites on this PC or account. */
  needs: string;
  transport: McpTransport;
  /** Standard mcpServers JSON block prefilled into the setup dialog. */
  setupText: string;
  /** Extra search terms (product aliases, keywords). */
  tags?: readonly string[];
}

export interface McpRegistryEntry {
  /** Normalized name suggestion (valid MCP_NAME). */
  name: string;
  title: string;
  description: string;
  version: string;
  repositoryUrl: string | null;
  transport: McpTransport;
  url: string | null;
  command: string | null;
  args: string[];
  secretNames: string[];
  auth: McpPluginAuth;
  setupText: string;
  /** Always 'registry' so the UI distinguishes unverified public registry hits from curated entries. */
  source: 'registry';
}

export const MCP_CATALOG_CHECKED = '10 December 2026';

const jsonRemote = (name: string, url: string, headers?: Record<string, string>) =>
  JSON.stringify(
    {
      mcpServers: {
        [name]: {
          type: 'http',
          url,
          ...(headers && Object.keys(headers).length ? { headers } : {}),
        },
      },
    },
    null,
    2,
  );

const jsonStdio = (name: string, command: string, args: string[], env?: Record<string, string>) =>
  JSON.stringify(
    {
      mcpServers: {
        [name]: {
          command,
          args,
          ...(env && Object.keys(env).length ? { env } : {}),
        },
      },
    },
    null,
    2,
  );

export const MCP_PLUGIN_CATALOG: readonly McpPluginEntry[] = [
  // ---- 3D and audio ----
  {
    name: 'tripo',
    title: 'Tripo3D',
    category: '3d_audio',
    maintainer: 'official',
    auth: 'oauth',
    blurb:
      'Generate, texture, retopologize, rig, and animate 3D models through Tripo Studio. Signs in with your Tripo account in the browser and uses your Tripo credits.',
    canDo: [
      'Generate 3D models from text prompts or reference images',
      'Texture, retopologize, rig, animate, and export meshes',
      'Check background generation jobs and download finished assets',
    ],
    cannotDo: [
      'Cannot touch local files outside what your chat explicitly saves',
      'Spends your Tripo Studio credits on generation jobs',
    ],
    setupUrl: 'https://github.com/Tripo-Developer/Tripo-Studio-MCP',
    setupSite: 'github.com/Tripo-Developer/Tripo-Studio-MCP',
    needs: 'A Tripo Studio account (browser sign-in)',
    transport: 'http',
    setupText: jsonRemote('tripo', 'https://msapi.tripo3d.ai/mcp'),
    tags: ['tripo3d', '3d', 'glb', 'mesh', 'rig', 'assets'],
  },
  {
    name: 'meshy',
    title: 'Meshy',
    category: '3d_audio',
    maintainer: 'official',
    auth: 'api_key',
    blurb:
      'Make 3D models and textures from a sentence or a picture. Needs a Meshy account and its API key; it uses your Meshy credits.',
    canDo: [
      'Generate 3D meshes from text or reference images',
      'Apply PBR textures, remesh models, and poll generation tasks',
    ],
    cannotDo: [
      'Cannot access your projects unless you save outputs into them',
      'Spends your Meshy API credits on each generation',
    ],
    setupUrl: 'https://docs.meshy.ai/en/api/local-mcp',
    setupSite: 'docs.meshy.ai',
    needs: 'Node.js (for npx) and a Meshy API key',
    transport: 'stdio',
    setupText: jsonStdio('meshy', 'npx', ['-y', '@meshy-ai/meshy-mcp-server'], {
      MESHY_API_KEY: '<your Meshy API key>',
    }),
    tags: ['meshy3d', '3d', 'glb', 'textures', 'assets'],
  },
  {
    name: 'elevenlabs',
    title: 'ElevenLabs',
    category: '3d_audio',
    maintainer: 'official',
    auth: 'oauth',
    blurb:
      'Create sound effects, voiceovers, and audio assets using ElevenLabs. Signs in with your ElevenLabs account in the browser; jobs use your ElevenLabs quota.',
    canDo: [
      'Generate speech, sound effects, and voice clips from prompts',
      'List available voices and manage ElevenLabs audio tasks',
    ],
    cannotDo: [
      'Cannot play or modify local files without your chat approval',
      'Uses your ElevenLabs character and generation quota',
    ],
    setupUrl: 'https://elevenlabs.io/docs/agents-platform/operate/hosted-mcp',
    setupSite: 'elevenlabs.io/docs',
    needs: 'An ElevenLabs account (browser sign-in). If the sign-in is refused, use ElevenLabs (API key) instead',
    transport: 'http',
    setupText: jsonRemote('elevenlabs', 'https://api.elevenlabs.io/v1/mcp'),
    tags: ['audio', 'sfx', 'voice', 'tts', 'sound'],
  },
  {
    name: 'elevenlabs_key',
    title: 'ElevenLabs (API key)',
    category: '3d_audio',
    maintainer: 'official',
    auth: 'api_key',
    blurb:
      'Create sound effects, voiceovers, and audio assets using ElevenLabs. Runs its own server on this computer with your ElevenLabs API key; jobs use your ElevenLabs quota.',
    canDo: [
      'Generate speech, sound effects, and voice clips from prompts',
      'List available voices and manage ElevenLabs audio tasks',
    ],
    cannotDo: [
      'Cannot play or modify local files without your chat approval',
      'Uses your ElevenLabs character and generation quota',
    ],
    setupUrl: 'https://github.com/elevenlabs/elevenlabs-mcp',
    setupSite: 'github.com/elevenlabs/elevenlabs-mcp',
    needs:
      'uv (for uvx) and an ElevenLabs API key. Its maker now prefers the hosted server above; this one still works with a key',
    transport: 'stdio',
    setupText: jsonStdio('elevenlabs_key', 'uvx', ['elevenlabs-mcp'], {
      ELEVENLABS_API_KEY: '<your ElevenLabs API key>',
    }),
    tags: ['audio', 'sfx', 'voice', 'tts', 'sound'],
  },

  // ---- Game engines and 3D editors ----
  {
    name: 'blender',
    title: 'Blender',
    category: 'engines',
    maintainer: 'community',
    auth: 'local_bridge',
    blurb:
      'Inspect and build scenes, meshes, materials, shaders, and renders inside a running Blender window via a local add-on bridge.',
    canDo: [
      'Inspect scene objects, materials, and hierarchies in Blender',
      'Create meshes, assign materials, adjust modifiers, and render previews',
    ],
    cannotDo: [
      'Requires Blender open on this computer with the companion add-on enabled',
      'Every scene-editing tool asks for your approval on a card first',
    ],
    setupUrl: 'https://github.com/ahujasid/mcp-for-blender',
    setupSite: 'github.com/ahujasid/mcp-for-blender',
    needs: 'uv (for uvx) and Blender open with the mcp-for-blender add-on',
    transport: 'stdio',
    setupText: jsonStdio('blender', 'uvx', ['mcp-for-blender']),
    tags: ['3d', 'modeling', 'render', 'mesh'],
  },
  {
    name: 'unity',
    title: 'Unity Editor',
    category: 'engines',
    maintainer: 'community',
    auth: 'local_bridge',
    blurb: 'Bridge chats to an open Unity Editor to inspect scenes, manage assets, edit scripts, and run Unity tests.',
    canDo: [
      'Read Unity scene hierarchies, components, console logs, and assets',
      'Create or update GameObjects, materials, and run Editor tests when approved',
    ],
    cannotDo: [
      'Requires the Unity MCP UPM package installed in your Unity project and Editor open',
      'Cannot publish builds or touch Unity Cloud accounts',
    ],
    setupUrl: 'https://github.com/CoplayDev/unity-mcp',
    setupSite: 'github.com/CoplayDev/unity-mcp',
    needs: 'uv (for uvx), Unity Editor open, and the CoplayDev unity-mcp package',
    transport: 'stdio',
    setupText: jsonStdio('unity', 'uvx', ['--from', 'mcpforunityserver', 'mcp-for-unity', '--transport', 'stdio']),
    tags: ['game', 'unity3d', 'csharp', 'mobile'],
  },
  {
    name: 'godot',
    title: 'Godot Engine',
    category: 'engines',
    maintainer: 'community',
    auth: 'local_bridge',
    blurb: 'Connect chats to your local Godot project to inspect scene trees, run projects, and read debug output.',
    canDo: [
      'Inspect Godot scenes, nodes, and project settings',
      'Launch the editor or run a scene and read console errors when approved',
    ],
    cannotDo: [
      'Requires Godot installed on this computer (and Node.js for npx)',
      'Cannot export store builds without your explicit approval',
    ],
    setupUrl: 'https://github.com/Coding-Solo/godot-mcp',
    setupSite: 'github.com/Coding-Solo/godot-mcp',
    needs: 'Node.js (for npx) and Godot installed locally',
    transport: 'stdio',
    setupText: jsonStdio('godot', 'npx', ['-y', '@coding-solo/godot-mcp']),
    tags: ['game', 'gdscript', '2d', '3d'],
  },
  {
    name: 'unreal',
    title: 'Unreal Engine',
    category: 'engines',
    maintainer: 'official',
    auth: 'local_bridge',
    blurb:
      'Connect chats to an open Unreal Engine editor (5.8 or newer) through Epic Games experimental built-in MCP server to inspect scenes, Blueprints, and run editor tests.',
    canDo: [
      'Inspect levels, actors, materials, and Blueprints inside an open Unreal editor',
      'Edit scenes, run automation tests, or trigger editor tools when you approve each call',
    ],
    cannotDo: [
      'Experimental: requires Unreal Engine 5.8 or newer with the Model Context Protocol and Toolset Registry plugins on, and its server started in each editor session unless you turn on auto start',
      'Cannot package store builds or access your Epic Games account',
    ],
    setupUrl: 'https://dev.epicgames.com/documentation/en-us/unreal-engine/unreal-mcp-in-unreal-editor',
    setupSite: 'dev.epicgames.com',
    needs: 'Unreal Engine 5.8 or newer, open, with the experimental Model Context Protocol server started on port 8000',
    transport: 'http',
    setupText: jsonRemote('unreal', 'http://127.0.0.1:8000/mcp'),
    tags: ['game', 'ue5', 'ue58', 'ue59', 'unrealengine', '3d', 'blueprints'],
  },

  // ---- Cloud and deploy ----
  {
    name: 'cloudflare',
    title: 'Cloudflare',
    category: 'cloud',
    maintainer: 'official',
    auth: 'oauth',
    blurb:
      'Inspect and manage Cloudflare Workers, DNS, R2, D1, KV, and Zero Trust through Cloudflare official remote MCP server.',
    canDo: [
      'Query Workers, DNS records, R2 buckets, D1 databases, and KV namespaces',
      'Manage Cloudflare resources using compact Code Mode (~1,000 tokens)',
    ],
    cannotDo: [
      'Cannot access accounts you do not grant during browser sign-in',
      'Write operations ask for approval before changing live infrastructure',
    ],
    setupUrl: 'https://developers.cloudflare.com/agents/model-context-protocol/cloudflare/servers-for-cloudflare/',
    setupSite: 'developers.cloudflare.com',
    needs: 'A Cloudflare account (browser sign-in)',
    transport: 'http',
    setupText: jsonRemote('cloudflare', 'https://mcp.cloudflare.com/mcp'),
    tags: ['workers', 'dns', 'r2', 'd1', 'kv', 'hosting'],
  },
  {
    name: 'cloudflare_docs',
    title: 'Cloudflare Docs',
    category: 'cloud',
    maintainer: 'official',
    auth: 'none',
    blurb: 'Search live Cloudflare developer documentation and migration guides. No sign-in or API key needed.',
    canDo: ['Search up-to-date Cloudflare Workers, Pages, R2, D1, and Agents documentation'],
    cannotDo: ['Read-only: cannot view or modify your Cloudflare account'],
    setupUrl: 'https://developers.cloudflare.com/agents/model-context-protocol/cloudflare/servers-for-cloudflare/',
    setupSite: 'developers.cloudflare.com',
    needs: 'Nothing (public read-only server)',
    transport: 'http',
    setupText: jsonRemote('cloudflare_docs', 'https://docs.mcp.cloudflare.com/mcp'),
    tags: ['cloudflare', 'docs', 'reference'],
  },
  {
    name: 'github',
    title: 'GitHub',
    category: 'cloud',
    maintainer: 'official',
    auth: 'api_key',
    blurb:
      'Read repositories, search code, inspect pull requests, issues, and Actions logs through GitHub hosted MCP server.',
    canDo: [
      'Search repositories, read issues, pull requests, diffs, and CI logs',
      'Create issues or review comments when you approve the tool call',
    ],
    cannotDo: [
      'Sees only what the personal access token you make for it allows',
      'Mutating actions ask for approval before running',
    ],
    setupUrl: 'https://github.com/github/github-mcp-server',
    setupSite: 'github.com/github/github-mcp-server',
    needs:
      'A GitHub personal access token (GitHub, Settings, Developer settings). Browser sign-in needs an app registered with GitHub, which Nightport is not',
    transport: 'http',
    setupText: jsonRemote('github', 'https://api.githubcopilot.com/mcp/', {
      Authorization: 'Bearer <your GitHub personal access token>',
    }),
    tags: ['git', 'pr', 'issues', 'repos'],
  },
  {
    name: 'supabase',
    title: 'Supabase',
    category: 'cloud',
    maintainer: 'official',
    auth: 'oauth',
    blurb: 'Inspect Postgres schemas, read logs, run SQL, and manage Supabase projects and Edge Functions.',
    canDo: [
      'List projects, inspect tables and migrations, and read Edge Function logs',
      'Run SQL queries or create branches when you approve the call',
    ],
    cannotDo: [
      'Cannot touch projects outside the Supabase org you authorize',
      'Database writes ask for approval first',
    ],
    setupUrl: 'https://supabase.com/docs/guides/getting-started/mcp',
    setupSite: 'supabase.com/docs',
    needs: 'A Supabase account (browser sign-in)',
    transport: 'http',
    setupText: jsonRemote('supabase', 'https://mcp.supabase.com/mcp'),
    tags: ['postgres', 'database', 'sql', 'backend'],
  },
  {
    name: 'vercel',
    title: 'Vercel',
    category: 'cloud',
    maintainer: 'official',
    auth: 'oauth',
    blurb: 'Check deployments, inspect build and runtime logs, and manage Vercel projects and domains.',
    canDo: ['Inspect deployments, read build errors, check project settings and domains'],
    cannotDo: [
      'Cannot deploy or change production settings without your approval',
      'Scoped strictly to the Vercel team you sign in to',
    ],
    setupUrl: 'https://vercel.com/docs/mcp/vercel-mcp',
    setupSite: 'vercel.com/docs',
    needs: 'A Vercel account (browser sign-in)',
    transport: 'http',
    setupText: jsonRemote('vercel', 'https://mcp.vercel.com'),
    tags: ['deploy', 'nextjs', 'hosting', 'logs'],
  },
  {
    name: 'neon',
    title: 'Neon Postgres',
    category: 'cloud',
    maintainer: 'official',
    auth: 'oauth',
    blurb: 'Inspect Neon Postgres databases, create safe dev branches, and run SQL queries.',
    canDo: ['List databases and branches, inspect schemas, and run SQL queries'],
    cannotDo: ['Schema changes and migrations wait for your approval first'],
    setupUrl: 'https://neon.tech/docs/ai/neon-mcp-server',
    setupSite: 'neon.tech/docs',
    needs: 'A Neon account (browser sign-in)',
    transport: 'http',
    setupText: jsonRemote('neon', 'https://mcp.neon.tech/mcp'),
    tags: ['postgres', 'database', 'sql'],
  },
  {
    name: 'stripe',
    title: 'Stripe',
    category: 'cloud',
    maintainer: 'official',
    auth: 'oauth',
    blurb: 'Look up Stripe docs, inspect products, prices, and test-mode customers or payment links.',
    canDo: [
      'Search Stripe API docs and inspect products, prices, and invoices',
      'Create test-mode resources when you explicitly approve',
    ],
    cannotDo: [
      'Keep scoped to test mode unless you intentionally authorize live access',
      'Every write call asks for approval before running',
    ],
    setupUrl: 'https://docs.stripe.com/mcp',
    setupSite: 'docs.stripe.com',
    needs: 'A Stripe account (browser sign-in)',
    transport: 'http',
    setupText: jsonRemote('stripe', 'https://mcp.stripe.com'),
    tags: ['payments', 'billing', 'subscriptions'],
  },
  {
    name: 'sentry',
    title: 'Sentry',
    category: 'cloud',
    maintainer: 'official',
    auth: 'oauth',
    blurb: 'Pull crash stack traces, error groups, and release regressions straight into your debugging chats.',
    canDo: ['Search issues, inspect stack traces, breadcrumbs, and affected releases'],
    cannotDo: ['Cannot modify your source code or deploy fixes on its own'],
    setupUrl: 'https://docs.sentry.io/product/sentry-mcp/',
    setupSite: 'docs.sentry.io',
    needs: 'A Sentry account (browser sign-in)',
    transport: 'http',
    setupText: jsonRemote('sentry', 'https://mcp.sentry.dev/mcp'),
    tags: ['errors', 'crashes', 'monitoring', 'debugging'],
  },
  {
    name: 'posthog',
    title: 'PostHog',
    category: 'cloud',
    maintainer: 'official',
    auth: 'oauth',
    blurb: 'Query product analytics, funnels, feature flags, and session insights from PostHog.',
    canDo: ['Query events, insights, errors, and feature flags'],
    cannotDo: ['Cannot change production feature flags without your approval'],
    setupUrl: 'https://posthog.com/docs/model-context-protocol',
    setupSite: 'posthog.com/docs',
    needs: 'A PostHog account (browser sign-in)',
    transport: 'http',
    setupText: jsonRemote('posthog', 'https://mcp.posthog.com/mcp'),
    tags: ['analytics', 'telemetry', 'flags'],
  },

  // ---- Code and docs ----
  {
    name: 'context7',
    title: 'Context7 Docs',
    category: 'code_docs',
    maintainer: 'official',
    auth: 'none',
    blurb:
      'Fetch current, version-accurate documentation and code examples for any library or SDK. Its maker recommends an API key; without one it may be limited.',
    canDo: ['Look up live documentation for npm, Python, Unity, React, and hundreds of SDKs'],
    cannotDo: ['Read-only: cannot access your files, projects, or accounts'],
    setupUrl: 'https://context7.com',
    setupSite: 'context7.com',
    needs: 'Nothing to start. A Context7 API key, added as an Authorization header, raises its limits',
    transport: 'http',
    setupText: jsonRemote('context7', 'https://mcp.context7.com/mcp'),
    tags: ['docs', 'documentation', 'libraries', 'upstash'],
  },
  {
    name: 'playwright',
    title: 'Playwright Browser',
    category: 'code_docs',
    maintainer: 'official',
    auth: 'none',
    blurb:
      'Official Microsoft Playwright MCP server. Lets chats open a real browser, click through web apps, and take screenshots.',
    canDo: [
      'Open web pages, click buttons, fill forms, and read console errors',
      'Capture screenshots and inspect accessibility snapshots',
    ],
    cannotDo: [
      'Runs a separate clean browser profile, not your personal Chrome logins',
      'Requires Node.js on this computer',
    ],
    setupUrl: 'https://github.com/microsoft/playwright-mcp',
    setupSite: 'github.com/microsoft/playwright-mcp',
    needs: 'Node.js (for npx)',
    transport: 'stdio',
    setupText: jsonStdio('playwright', 'npx', ['-y', '@playwright/mcp@latest']),
    tags: ['browser', 'testing', 'e2e', 'web', 'screenshots'],
  },
  {
    name: 'maestro',
    title: 'Maestro Mobile QA',
    category: 'code_docs',
    maintainer: 'official',
    auth: 'local_bridge',
    blurb:
      'Official Mobile-Dev-Inc Maestro MCP server. Lets chats inspect live UI hierarchies and run mobile flows on iOS Simulators, Android Emulators, or connected devices.',
    canDo: [
      'Inspect live mobile screen hierarchies and capture screenshots on emulators or simulators',
      'Tap buttons, enter text, and run repeatable Maestro YAML flows when you approve',
    ],
    cannotDo: [
      'Requires Maestro CLI and Java 17+ (JAVA_HOME) installed on this computer with a simulator or emulator running',
      'Cannot sign or upload builds to the App Store or Google Play',
    ],
    setupUrl: 'https://docs.maestro.dev/getting-started/maestro-mcp',
    setupSite: 'docs.maestro.dev',
    needs: 'Maestro CLI (maestro on PATH), Java 17+, and an open emulator or simulator',
    transport: 'stdio',
    setupText: jsonStdio('maestro', 'maestro', ['mcp']),
    tags: ['mobile', 'ios', 'android', 'emulator', 'simulator', 'testing', 'e2e', 'qa'],
  },
  {
    name: 'firecrawl',
    title: 'Firecrawl',
    category: 'code_docs',
    maintainer: 'official',
    auth: 'oauth',
    blurb: 'Scrape, crawl, and extract clean Markdown from web pages and documentation sites.',
    canDo: ['Search the web and turn web pages or docs into clean Markdown'],
    cannotDo: ['Uses your Firecrawl credits; cannot bypass logins or private pages'],
    setupUrl: 'https://docs.firecrawl.dev/mcp-server',
    setupSite: 'docs.firecrawl.dev',
    needs: 'A Firecrawl account (browser sign-in)',
    transport: 'http',
    setupText: jsonRemote('firecrawl', 'https://mcp.firecrawl.dev/v2/mcp-oauth'),
    tags: ['scrape', 'crawl', 'web', 'markdown'],
  },
  {
    name: 'brave_search',
    title: 'Brave Search',
    category: 'code_docs',
    maintainer: 'official',
    auth: 'api_key',
    blurb:
      'Web, news, and image search powered by the official Brave Search MCP server (includes a free monthly tier).',
    canDo: ['Run web, news, local, and image searches from any chat'],
    cannotDo: ['Read-only web search; requires Node.js 22+ and a Brave Search API key'],
    setupUrl: 'https://github.com/brave/brave-search-mcp-server',
    setupSite: 'github.com/brave/brave-search-mcp-server',
    needs: 'Node.js (for npx) and a Brave Search API key',
    transport: 'stdio',
    setupText: jsonStdio('brave_search', 'npx', ['-y', '@brave/brave-search-mcp-server', '--transport', 'stdio'], {
      BRAVE_API_KEY: '<your Brave API key>',
    }),
    tags: ['search', 'web', 'research'],
  },

  // ---- Design and team ----
  {
    name: 'linear',
    title: 'Linear',
    category: 'design_team',
    maintainer: 'official',
    auth: 'oauth',
    blurb: 'Read and track Linear issues, cycles, projects, and comments from Nightport.',
    canDo: ['Search and read issues, projects, and cycles', 'Create or update tickets when you approve the action'],
    cannotDo: ['Scoped to the Linear workspace you sign in to'],
    setupUrl: 'https://linear.app/docs/mcp',
    setupSite: 'linear.app/docs',
    needs: 'A Linear account (browser sign-in)',
    transport: 'http',
    setupText: jsonRemote('linear', 'https://mcp.linear.app/mcp'),
    tags: ['issues', 'tasks', 'tracker', 'pm'],
  },
  {
    name: 'notion',
    title: 'Notion',
    category: 'design_team',
    maintainer: 'official',
    auth: 'oauth',
    blurb: 'Search, read, and update Notion pages and databases you explicitly share during sign-in.',
    canDo: ['Search and read shared Notion docs and databases', 'Create or edit pages when approved'],
    cannotDo: ['Cannot see Notion pages you did not share during OAuth sign-in'],
    setupUrl: 'https://developers.notion.com/docs/mcp',
    setupSite: 'developers.notion.com',
    needs: 'A Notion account (browser sign-in)',
    transport: 'http',
    setupText: jsonRemote('notion', 'https://mcp.notion.com/mcp'),
    tags: ['notes', 'wiki', 'docs', 'workspace'],
  },
  {
    name: 'atlassian',
    title: 'Jira and Confluence',
    category: 'design_team',
    maintainer: 'official',
    auth: 'oauth',
    blurb: 'Search and read Jira tickets and Confluence pages through Atlassian official remote MCP server.',
    canDo: ['Search Jira issues and Confluence pages', 'Update tickets or pages when you approve'],
    cannotDo: ['Scoped to your Atlassian OAuth permissions'],
    setupUrl:
      'https://support.atlassian.com/atlassian-ai-gateway/docs/get-started-with-the-atlassian-remote-mcp-server/',
    setupSite: 'support.atlassian.com',
    needs: 'An Atlassian account (browser sign-in)',
    transport: 'http',
    setupText: jsonRemote('atlassian', 'https://mcp.atlassian.com/v2/mcp'),
    tags: ['jira', 'confluence', 'tickets', 'wiki'],
  },
];

export function findCatalogPlugin(idOrName: string): McpPluginEntry | null {
  const key = idOrName.trim().toLowerCase();
  if (!key) return null;
  return (
    MCP_PLUGIN_CATALOG.find(
      (p) => p.name === key || p.title.toLowerCase() === key || p.tags?.some((t) => t.toLowerCase() === key),
    ) ?? null
  );
}

function normalizeRemoteUrl(raw: string): string | null {
  try {
    const u = new URL(raw.trim());
    const pathname = u.pathname.replace(/\/+$/, '') || '/';
    return `${u.protocol.toLowerCase()}//${u.host.toLowerCase()}${pathname}`;
  } catch {
    return null;
  }
}

/** Matches a remote MCP server URL against verified entries in MCP_PLUGIN_CATALOG. */
export function findCatalogPluginByUrl(rawUrl: string): McpPluginEntry | null {
  const target = normalizeRemoteUrl(rawUrl);
  if (!target) return null;
  for (const entry of MCP_PLUGIN_CATALOG) {
    if (entry.transport === 'stdio') continue;
    const match = /"url"\s*:\s*"([^"]+)"/.exec(entry.setupText);
    if (!match?.[1]) continue;
    if (normalizeRemoteUrl(match[1]) === target) return entry;
  }
  return null;
}

export function searchMcpCatalog(query?: string, category?: McpPluginCategory | 'all'): McpPluginEntry[] {
  const q = (query ?? '').trim().toLowerCase();
  const terms = q ? q.split(/\s+/).filter(Boolean) : [];
  return MCP_PLUGIN_CATALOG.filter((p) => {
    if (category && category !== 'all' && p.category !== category) return false;
    if (terms.length === 0) return true;
    const hay = [p.name, p.title, p.blurb, p.setupSite, p.needs, ...(p.tags ?? []), ...p.canDo].join(' ').toLowerCase();
    return terms.every((t) => hay.includes(t));
  });
}

export function authLabel(auth: McpPluginAuth): string {
  switch (auth) {
    case 'oauth':
      return 'Browser sign-in';
    case 'api_key':
      return 'API key';
    case 'none':
      return 'No sign-in';
    case 'local_bridge':
      return 'Local app';
  }
}

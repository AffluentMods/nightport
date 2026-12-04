import type { ForgeConfig } from '@electron-forge/shared-types';
import { MakerSquirrel } from '@electron-forge/maker-squirrel';
import { MakerZIP } from '@electron-forge/maker-zip';
import { VitePlugin } from '@electron-forge/plugin-vite';
import { FusesPlugin } from '@electron-forge/plugin-fuses';
import { FuseV1Options, FuseVersion } from '@electron/fuses';
import { cpSync, existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { EDITION } from './edition.config';

const ROOT = process.cwd();

// Packages the main process loads from node_modules at runtime instead of bundling: the SDKs find
// their native binaries relative to their own folders, and the Gemini CLI runs under the system Node.
// The public edition (edition.config.ts) has no subscription models, so it ships neither SDK.
const RUNTIME_PACKAGES = EDITION === 'private' ? ['@anthropic-ai/claude-agent-sdk', '@openai/codex-sdk'] : [];

/** Every installed package the given ones need (dependencies, peers, and installed optional ones). */
function closure(roots: string[]): string[] {
  const seen = new Set<string>();
  const queue = [...roots];
  while (queue.length) {
    const name = queue.shift()!;
    if (seen.has(name)) continue;
    const manifest = path.join(ROOT, 'node_modules', name, 'package.json');
    if (!existsSync(manifest)) continue;
    seen.add(name);
    const pkg = JSON.parse(readFileSync(manifest, 'utf8')) as Record<string, Record<string, string> | undefined>;
    queue.push(...Object.keys({ ...pkg.dependencies, ...pkg.peerDependencies, ...pkg.optionalDependencies }));
  }
  return [...seen].sort();
}

const runtime = closure(RUNTIME_PACKAGES);
// Anything another program runs or reads must be outside the asar archive: native binaries and the
// memory server (system Node).
const unpack = ['**/.vite/build/stdio-server.cjs', '**/*.exe', '**/*.node'];

const config: ForgeConfig = {
  packagerConfig: {
    asar: { unpack: `{${unpack.join(',')}}` },
    executableName: 'Nightport',
    icon: path.join(ROOT, 'assets', 'icon'),
    appCopyright: '© 2026 Affluent Labs LLC. All rights reserved.',
    // macOS 15 asks before an app talks to the local network (Desktop link, Ollama on another PC).
    extendInfo: {
      NSLocalNetworkUsageDescription:
        'Nightport talks to devices on your network only when you use Desktop link or a model server on another computer.',
    },
  },
  rebuildConfig: {},
  hooks: {
    // The Vite plugin packages only its bundles; copy the runtime packages in beside them.
    packageAfterCopy: async (_config, buildPath) => {
      for (const name of runtime) {
        cpSync(path.join(ROOT, 'node_modules', name), path.join(buildPath, 'node_modules', name), { recursive: true });
      }
    },
  },
  makers: [
    new MakerSquirrel({ name: 'Nightport', setupIcon: path.join(ROOT, 'assets', 'icon.ico'), noMsi: true }),
    new MakerZIP({}, ['win32']),
    // The public edition's .deb (scripts/release/build-linux.sh, in WSL). Named, not imported, so
    // Forge loads the maker only when it makes for Linux. Windows uses installer/nightport.iss.
    {
      name: '@electron-forge/maker-deb',
      platforms: ['linux'],
      config: {
        options: {
          name: 'nightport',
          productName: 'Nightport',
          genericName: 'AI chat',
          description: 'Every AI model in one window, on your own API keys',
          productDescription:
            'Nightport puts the AI models you use in one window, on your own API keys: Anthropic, ' +
            'OpenAI, Gemini, OpenRouter and Ollama. Chats, profiles and keys stay on this computer.',
          bin: 'Nightport',
          icon: path.join(ROOT, 'assets', 'logo.png'),
          categories: ['Development', 'Utility'],
          section: 'devel',
          maintainer: 'Affluent Labs LLC',
          homepage: 'https://nightport.affluentlabs.dev',
        },
      },
    },
  ],
  plugins: [
    new VitePlugin({
      build: [
        { entry: 'electron/main.ts', config: 'vite.main.config.mts', target: 'main' },
        { entry: 'electron/preload.ts', config: 'vite.preload.config.mts', target: 'preload' },
        { entry: 'electron/memory/stdio-server.ts', config: 'vite.main.config.mts', target: 'main' },
      ],
      renderer: [{ name: 'main_window', config: 'vite.renderer.config.mts' }],
    }),
    // Flipped at package time. Tests read them back from the packaged exe (tests/e2e/fuses.spec.ts).
    new FusesPlugin({
      version: FuseVersion.V1,
      [FuseV1Options.RunAsNode]: false,
      [FuseV1Options.EnableCookieEncryption]: true,
      [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false,
      [FuseV1Options.EnableNodeCliInspectArguments]: false,
      [FuseV1Options.EnableEmbeddedAsarIntegrityValidation]: true,
      [FuseV1Options.OnlyLoadAppFromAsar]: true,
    }),
  ],
};

export default config;

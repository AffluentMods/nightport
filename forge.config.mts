import type { ForgeConfig } from '@electron-forge/shared-types';
import { MakerSquirrel } from '@electron-forge/maker-squirrel';
import { MakerZIP } from '@electron-forge/maker-zip';
import { VitePlugin } from '@electron-forge/plugin-vite';
import { FusesPlugin } from '@electron-forge/plugin-fuses';
import { FuseV1Options, FuseVersion } from '@electron/fuses';
import { defaultSanitizePackageJson } from '@electron/packager';
import { cpSync, existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { EDITION, isCliProgram, resolveRuntimePackages, RUNTIME_PACKAGES } from './edition.config';

const ROOT = process.cwd();

// Packages the main process loads from node_modules at runtime instead of bundling (the list and
// which edition ships what are in edition.config.ts). Only the private edition ships the Claude Code
// and Codex programs too; the public one runs the copies the person installed and signed in to.
const runtime = resolveRuntimePackages(ROOT, RUNTIME_PACKAGES, EDITION === 'public' ? isCliProgram : undefined);
// Anything another program runs or reads must be outside the asar archive: native binaries and the
// memory server (system Node).
const unpack = ['**/.vite/build/stdio-server.cjs', '**/*.exe', '**/*.node'];
// The public build's package.json names no private-only package (it ships none of them).
// A checkout of the public repo has no electron/private folder, and so nothing to drop.
const privateList = path.join(ROOT, 'electron', 'private', 'runtime-packages.json');
const privateOnly: string[] =
  EDITION === 'public' && existsSync(privateList) ? JSON.parse(readFileSync(privateList, 'utf8')) : [];
const dropPrivateOnly = (pkg: Record<string, unknown>) => {
  for (const field of ['dependencies', 'optionalDependencies', 'peerDependencies']) {
    const deps = pkg[field] as Record<string, string> | undefined;
    for (const name of privateOnly) if (deps) delete deps[name];
  }
  return pkg;
};

const config: ForgeConfig = {
  packagerConfig: {
    asar: { unpack: `{${unpack.join(',')}}` },
    executableName: 'Nightport',
    sanitizePackageJson: [defaultSanitizePackageJson, dropPrivateOnly],
    icon: path.join(ROOT, 'assets', 'icon'),
    appCopyright: '© 2026 Affluent Labs LLC. All rights reserved.',
    // macOS 15 asks before an app talks to the local network (Desktop link, Ollama on another PC).
    extendInfo: {
      NSMicrophoneUsageDescription:
        'Nightport uses the microphone only while you record a voice message, to turn it into text.',
      NSLocalNetworkUsageDescription:
        'Nightport talks to devices on your network only when you use Desktop link or a model server on another computer.',
    },
  },
  rebuildConfig: {},
  hooks: {
    // The Vite plugin packages only its bundles; copy the runtime packages in beside them.
    packageAfterCopy: async (_config, buildPath) => {
      for (const [name, sourceDir] of runtime) {
        cpSync(sourceDir, path.join(buildPath, 'node_modules', name), { recursive: true });
      }
      for (const name of RUNTIME_PACKAGES) {
        const copied = path.join(buildPath, 'node_modules', name, 'package.json');
        if (!existsSync(copied)) {
          throw new Error(`Runtime package "${name}" was not copied into ${buildPath}`);
        }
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

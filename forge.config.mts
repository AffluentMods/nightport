import type { ForgeConfig } from '@electron-forge/shared-types';
import { MakerSquirrel } from '@electron-forge/maker-squirrel';
import { MakerZIP } from '@electron-forge/maker-zip';
import { VitePlugin } from '@electron-forge/plugin-vite';
import { FusesPlugin } from '@electron-forge/plugin-fuses';
import { FuseV1Options, FuseVersion } from '@electron/fuses';
import { defaultSanitizePackageJson } from '@electron/packager';
import { chmodSync, cpSync, existsSync, globSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import {
  EDITION,
  isBuildOnly,
  isCliProgram,
  resolveRuntimePackages,
  RUNTIME_PACKAGES,
  shipsFile,
} from './edition.config';
import { licenceTexts } from './scripts/release/licence-texts.mjs';

const ROOT = process.cwd();

// Packages the main process loads from node_modules at runtime instead of bundling (the list and
// which edition ships what are in edition.config.ts). Only the private edition ships the Claude Code
// and Codex programs too; the public one runs the copies the person installed and signed in to.
const runtime = resolveRuntimePackages(
  ROOT,
  RUNTIME_PACKAGES,
  (name) => isBuildOnly(name) || (EDITION === 'public' && isCliProgram(name)),
);
// Anything another program runs or reads must be outside the asar archive: native binaries and the
// memory server and Codex's step hook (system Node).
const unpack = [
  '**/.vite/build/stdio-server.cjs',
  '**/.vite/build/step-hook.cjs',
  '**/.vite/build/performance-worker.cjs',
  '**/.vite/build/backup-worker.cjs',
  '**/.vite/build/undo-worker.cjs',
  '**/*.exe',
  '**/*.node',
  '**/conpty.dll',
  '**/spawn-helper',
];
// The public build's package.json names no private-only package (it ships none of them).
// A checkout of the public repo has no electron/private folder, and so nothing to drop.
const privateList = path.join(ROOT, 'electron', 'private', 'private-packages.json');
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
    // The terminal helper and our Node workers resolve against app.asar.unpacked.
    osxUniversal: { mergeASARs: true },
    // Only intermediate universal slices. Electron's arm64 archive includes
    // ad hoc resource manifests missing on x64. They describe the unmerged
    // files. The release script signs and verifies the merged app afterwards.
    afterComplete: [
      async ({ platform, buildPath }) => {
        if (platform !== 'darwin' || !path.basename(path.dirname(buildPath)).startsWith('electron-packager-universal-'))
          return;
        const root = path.join(buildPath, 'Nightport.app');
        // Electron's Intel helpers ship unsigned. The merged framework is
        // re-sealed by Packager before the final Developer ID signing pass.
        for (const file of globSync('Contents/Frameworks/Electron Framework.framework/Versions/A/Helpers/*', {
          cwd: root,
        })) {
          execFileSync('/usr/bin/codesign', ['--sign', '-', '--force', path.join(root, file)]);
        }
        execFileSync('/usr/bin/codesign', [
          '--sign',
          '-',
          '--force',
          '--deep',
          path.join(root, 'Contents/Frameworks/Electron Framework.framework'),
        ]);
        for (const file of globSync('Contents/**/_CodeSignature/CodeResources', { cwd: root })) {
          const dest = path.join(buildPath, '..', 'slice-manifests', path.basename(buildPath), file);
          mkdirSync(path.dirname(dest), { recursive: true });
          renameSync(path.join(root, file), dest);
        }
      },
    ],
    asar: { unpack: `{${unpack.join(',')}}` },
    executableName: 'Nightport',
    sanitizePackageJson: [defaultSanitizePackageJson, dropPrivateOnly],
    icon: path.join(ROOT, 'assets', 'icon'),
    extraResource: [
      path.join(ROOT, 'LICENSE'),
      path.join(ROOT, 'THIRD_PARTY_NOTICES.md'),
      // A window on Linux has to bring its icon (electron/linux.ts).
      ...(process.platform === 'linux' ? [path.join(ROOT, 'assets', 'icon.png')] : []),
    ],
    appCopyright: '© 2026 Affluent Labs LLC. All rights reserved.',
    // macOS 15 asks before an app talks to the local network (Desktop link, Ollama on another PC).
    extendInfo: {
      NSMicrophoneUsageDescription:
        'Nightport uses the microphone only while you record a voice message, to turn it into text.',
      NSLocalNetworkUsageDescription:
        'Nightport talks to devices on your network only when you use Desktop link or a model server on another computer.',
    },
  },
  // node-pty's native part works with any Electron as it comes (or as npm compiled it, on Linux).
  rebuildConfig: { onlyModules: [] },
  hooks: {
    // The Vite plugin packages only its bundles; copy the runtime packages in beside them.
    packageAfterCopy: async (_config, buildPath, _electronVersion, platform, arch) => {
      for (const [name, sourceDir] of runtime) {
        cpSync(sourceDir, path.join(buildPath, 'node_modules', name), {
          recursive: true,
          filter: (file) => shipsFile(name, path.relative(sourceDir, file), platform, arch),
        });
      }
      const pty = path.join(buildPath, 'node_modules', 'node-pty');
      const native =
        platform === 'win32'
          ? path.join(pty, 'prebuilds', `${platform}-${arch}`, 'conpty.node')
          : path.join(
              pty,
              ...(platform === 'linux' ? ['build', 'Release'] : ['prebuilds', `${platform}-${arch}`]),
              'pty.node',
            );
      if (!existsSync(native))
        throw new Error(`The terminal's native part is missing: ${native}. Run npm ci on this system.`);
      // npm's copy of it isn't marked as a program, and macOS then can't start a shell.
      const helper = path.join(path.dirname(native), 'spawn-helper');
      if (platform === 'darwin') {
        // Universal packaging merges Mach-O slices by relative path. node-pty checks
        // build/Release first, so both slices and the helper must land there together.
        chmodSync(helper, 0o755);
        const build = path.join(pty, 'build');
        mkdirSync(build, { recursive: true });
        renameSync(path.dirname(native), path.join(build, 'Release'));
      } else if (existsSync(helper)) chmodSync(helper, 0o755);
      for (const name of RUNTIME_PACKAGES) {
        const copied = path.join(buildPath, 'node_modules', name, 'package.json');
        if (!existsSync(copied)) {
          throw new Error(`Runtime package "${name}" was not copied into ${buildPath}`);
        }
      }
      // Beside LICENSE and THIRD_PARTY_NOTICES.md: the npm packages' own licences.
      const unshipped = (name: string, own: boolean) =>
        EDITION === 'public' && ((own && privateOnly.includes(name)) || isCliProgram(name));
      writeFileSync(path.join(buildPath, '..', 'THIRD_PARTY_LICENSES.txt'), licenceTexts(ROOT, unshipped));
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
        { entry: 'electron/model-comparison/performance-worker.ts', config: 'vite.main.config.mts', target: 'main' },
        { entry: 'electron/backup/backup-worker.ts', config: 'vite.main.config.mts', target: 'main' },
        { entry: 'electron/undo/undo-worker.ts', config: 'vite.main.config.mts', target: 'main' },
        { entry: 'electron/main.ts', config: 'vite.main.config.mts', target: 'main' },
        { entry: 'electron/preload.ts', config: 'vite.preload.config.mts', target: 'preload' },
        { entry: 'electron/memory/stdio-server.ts', config: 'vite.main.config.mts', target: 'main' },
        { entry: 'electron/undo/step-hook.ts', config: 'vite.main.config.mts', target: 'main' },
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

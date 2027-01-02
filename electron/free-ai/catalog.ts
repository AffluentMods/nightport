// What the free AI is made of: Ollama (MIT licence) in the form its maker offers for building it into other programs,
// and two models (both Apache 2.0). Sizes are what the maker's servers said on 31 Dec 2026; the real ones are read
// while downloading. Why these: shared notes "freeai.md" of 2.0, and tests/qa/freeai.
import type { FreeAiSize } from '../shared/free-ai';

const GB = 1e9;

/** The maker's releases. ollama.com/download sends people to the same files. */
export const RELEASES = 'https://github.com/ollama/ollama/releases';
/** Every address the program may come from, redirects included. */
export const PROGRAM_HOSTS: readonly string[] = [
  'github.com',
  'release-assets.githubusercontent.com',
  'objects.githubusercontent.com',
];
/** Where a person gets it by hand. */
export const DOWNLOAD_PAGE = 'https://ollama.com/download';
/** Who signs it: the organisation in the Windows certificate, and the team in Apple's. */
export const WINDOWS_SIGNER = 'Ollama Inc.';
export const APPLE_TEAM = '3MU9H2V9Y9';

export interface ProgramFile {
  name: string;
  /** Size of the download, and of what comes out of it. */
  bytes: number;
  unpacked: number;
}

const PROGRAMS: Record<string, ProgramFile> = {
  'win32-x64': { name: 'ollama-windows-amd64.zip', bytes: 1.82 * GB, unpacked: 2.46 * GB },
  'win32-arm64': { name: 'ollama-windows-arm64.zip', bytes: 0.47 * GB, unpacked: 1 * GB },
  'darwin-arm64': { name: 'ollama-darwin.tgz', bytes: 0.2 * GB, unpacked: 0.65 * GB },
  'darwin-x64': { name: 'ollama-darwin.tgz', bytes: 0.2 * GB, unpacked: 0.65 * GB },
  'linux-x64': { name: 'ollama-linux-amd64.tar.zst', bytes: 1.76 * GB, unpacked: 2.77 * GB },
  'linux-arm64': { name: 'ollama-linux-arm64.tar.zst', bytes: 1.83 * GB, unpacked: 3 * GB },
};
export const programFor = (platform: string, arch: string): ProgramFile | null =>
  PROGRAMS[`${platform}-${arch}`] ?? null;

export interface FreeModel {
  size: FreeAiSize;
  model: string;
  name: string;
  bytes: number;
}

export const MODELS: Record<FreeAiSize, FreeModel> = {
  small: { size: 'small', model: 'gemma4:e2b', name: 'Gemma 4 E2B by Google', bytes: 4_587_157_000 },
  large: { size: 'large', model: 'gemma4:26b', name: 'Gemma 4 26B by Google', bytes: 18_731_026_000 },
};

/**
 * These think at length before they answer unless told not to: on a processor alone, minutes for a trivial question.
 * They are here for quick answers.
 */
export const ANSWERS_AT_ONCE: ReadonlySet<string> = new Set(Object.values(MODELS).map((m) => m.model));

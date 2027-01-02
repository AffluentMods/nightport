// Which of the programs under an AI are somebody's own: the browser a dev server opened its page in, with all its
// other tabs, or an editor with a text not saved yet. Nightport ends what it started, and never these. A name is used
// here only to leave a program alone, never to end one. No Electron imports.

const BROWSERS = [
  ...['chrome', 'google chrome', 'google chrome beta', 'google chrome dev', 'google chrome canary', 'google-chrome'],
  ...['chromium', 'chromium-browser', 'chromium-browse', 'msedge', 'microsoft edge', 'microsoft-edge'],
  ...['firefox', 'firefox-bin', 'firefox developer edition', 'firefox nightly', 'geckomain', 'librewolf', 'waterfox'],
  ...['zen', 'brave', 'brave browser', 'brave-browser', 'opera', 'opera gx', 'vivaldi', 'vivaldi-bin', 'arc', 'dia'],
  ...['comet', 'safari', 'iexplore', 'duckduckgo'],
];
const EDITORS = [
  ...['code', 'code - insiders', 'code-insiders', 'visual studio code', 'vscodium', 'codium', 'cursor', 'windsurf'],
  ...['zed', 'devenv', 'xcode', 'notepad', 'notepad++', 'sublime_text', 'sublime text', 'textedit', 'gedit', 'kate'],
  ...['gnome-text-editor', 'gnome-text-edit', 'idea', 'intellij idea', 'intellij idea ce', 'pycharm', 'pycharm ce'],
  ...['webstorm', 'rider', 'clion', 'goland', 'phpstorm', 'rubymine', 'datagrip', 'dataspell', 'rustrover', 'fleet'],
  ...['studio', 'android studio', 'unity', 'unity hub', 'unrealeditor', 'ue4editor', 'godot', 'blender', 'photoshop'],
  ...['gimp', 'winword', 'excel', 'powerpnt', 'outlook', 'onenote', 'microsoft word', 'microsoft excel'],
  ...['microsoft powerpoint', 'microsoft outlook', 'soffice', 'soffice.bin', 'libreoffice', 'explorer', 'finder'],
  ...['nautilus', 'dolphin'],
];
const OWN = new Set([...BROWSERS, ...EDITORS]);
const BROWSER = new Set(BROWSERS);

/**
 * A program's plain name: of its file, without .exe or the 64 of a 64-bit one. On macOS the name of its app, as the
 * file in there can be called anything (VS Code's is Electron).
 */
export function plainName(file: string): string {
  const app = /\/([^/]+)\.app\//.exec(file)?.[1];
  const name = (app ?? file.split(/[\\/]/).pop()!).trim().toLowerCase();
  return name.replace(/\.exe$/, '').replace(/64$/, '');
}

export const mayBeOwn = (name: string): boolean => OWN.has(name);

/** The same question for PowerShell, asked of a file name as Windows gives it. */
export const OWN_PATTERN = `^(${[...OWN].map((n) => n.replace(/[.+]/g, '\\$&')).join('|')})(64)?(\\.exe)?$`;

/** An option at the start of a word: an address the browser was opened with can hold the same letters. */
const option = (words: string) => new RegExp(`(?:^|\\s)["']?(?:${words})(?=$|[\\s"'=])`, 'i');

const TOOL_BROWSER = option(
  '--?headless|--remote-debugging-pipe|--enable-automation|-juggler-pipe|-juggler|-marionette',
);
/** A profile made for the moment, or for a tool. */
const TOOL_PROFILE =
  /(?:^|\s)["']?--?(?:user-data-dir|profile)[=\s]["']?[^"']*?(?:[\\/](?:temp|tmp)[\\/]|^\/tmp\/|[\\/]var[\\/]folders[\\/]|playwright|puppeteer|chrome-devtools-mcp)/i;
/** The browsers that tools download for themselves. */
const TOOL_FILE = /[\\/](?:ms-playwright|\.cache[\\/]puppeteer)[\\/]/i;
/** The editors that tools also run without a window, to build or render: nothing unsaved is in those. */
const WINDOWLESS: Record<string, RegExp> = {
  unity: option('-batchmode'),
  unrealeditor: option('-unattended|-nullrhi|-run'),
  ue4editor: option('-unattended|-nullrhi|-run'),
  blender: option('-b|--background'),
  godot: option('--headless'),
  devenv: option('/build|/rebuild|/clean'),
  soffice: option('--?headless'),
  'soffice.bin': option('--?headless'),
};

/** Whether a tool runs this one for itself. Without its command line it is taken for somebody's own. */
export function runByTool(name: string, line: string): boolean {
  if (!BROWSER.has(name)) return WINDOWLESS[name]?.test(line) ?? false;
  const file = /^"[^"]+"|^\S+/.exec(line)?.[0] ?? '';
  return TOOL_FILE.test(file) || TOOL_BROWSER.test(line) || TOOL_PROFILE.test(line);
}

/** Somebody's own browser or editor: left alone, with everything under it. */
export const isOwn = (name: string, line: string): boolean => mayBeOwn(name) && !runByTool(name, line);

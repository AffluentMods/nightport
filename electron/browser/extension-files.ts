// The extension's files, bundled into the main-process build (Vite), written out by
// BrowserService.extensionFolder() for loading unpacked: its code as text, its icons as they are.
const text = import.meta.glob('./extension/*.{json,js,html,css,svg}', {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>;
const icons = import.meta.glob('./extension/*.png', {
  query: '?inline',
  import: 'default',
  eager: true,
}) as Record<string, string>;

const named = <T>(files: Record<string, T>) =>
  Object.entries(files).map(([p, data]) => [p.slice('./extension/'.length), data] as const);

export const EXTENSION_FILES: Record<string, string | Buffer> = Object.fromEntries([
  ...named(text),
  ...named(icons).map(([name, url]) => [name, Buffer.from(url.slice(url.indexOf(',') + 1), 'base64')] as const),
]);

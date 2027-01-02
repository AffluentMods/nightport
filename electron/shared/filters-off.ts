/** What to say where files are listed while the project's own filters were off (electron/git-look.ts). */
export const filtersOffNote = (off: readonly string[]): string =>
  `This project has its own program for some files when they are committed (${off.join(', ')}). Nightport doesn't start it just to look, so such a file can be listed as changed when a commit would find nothing new in it.`;

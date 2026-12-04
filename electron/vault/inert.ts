// Model text in vault notes must render inert in Obsidian. Obsidian renders raw HTML (iframes
// included), and plugins I may install run code from a note: Dataview runs `dataviewjs` blocks and
// `$=` inline queries, Templater runs `<% %>` tags anywhere in a file (code blocks included) when it
// processes one. Remote images load from the web on render. So every piece of model text Nightport
// writes into the vault goes through inertMarkdown, and every file it writes through inertFile.
// No Electron imports.

/** A zero-width space, written as a code so it stays visible in the source. */
export const ZWSP = String.fromCharCode(0x200b);

/** Fenced code languages that plugins execute or query with. Renamed, so no plugin picks them up. */
const RUNNABLE_LANG =
  /^(dataview(js)?|query|js-?engine|templater.*|meta-bind.*|button|run-.*|exec.*|shell-commands?)$/i;

/** Link targets allowed to stay links: the web, mail, in-note anchors and relative paths. */
const SAFE_SCHEME = /^(https?|mailto):/i;

/**
 * Templater runs `<% ... %>` wherever it appears in a file it processes, code blocks and properties
 * included. A zero-width space between `<` and `%` breaks the tag without changing how it reads.
 */
export const inertFile = (text: string) => text.replace(/<%/g, `<${ZWSP}%`);

/** Inline code is shown as is, except Dataview's inline queries (`= expr`, `$= js`), which run. */
function inertInlineCode(span: string): string {
  return span.replace(/^(`+\s*)(?=\$?=)/, `$1${ZWSP}`);
}

/** Prose: no HTML, no tags or wikilinks by accident, no images, no links to schemes that do things. */
function inertProse(text: string): string {
  return (
    text
      // Raw HTML (script, iframe, img, style, comments): shown as text. Web and mail autolinks stay.
      .replace(/<(?!(https?:\/\/|mailto:)[^\s<>]*>)(?=[A-Za-z!/?])/g, '&lt;')
      // Images load on render (remote ones from the web): a link instead, followed only on a click.
      .replace(/!\[([^\]\n]*)\](?=[([])/g, '[image: $1]')
      // A [[wikilink]] to a note that doesn't exist, or an embed.
      .replace(/\[\[/g, '\\[\\[')
      // A #word becomes a tag in Obsidian.
      .replace(/(^|[\s(])#(?=[\p{L}\p{N}_/-]*\p{L})/gu, '$1\\#')
      // Links to anything but the web or mail (javascript:, data:, file:, obsidian:// and so on).
      .replace(/\]\(\s*<?\s*([A-Za-z][A-Za-z0-9+.-]*:[^)\n]*)\)/g, (m, target: string) =>
        SAFE_SCHEME.test(target) ? m : '](#unsafe-link)',
      )
  );
}

/**
 * Model text made inert for Obsidian. Code (fenced and inline) is kept, except code that plugins
 * run: fences in a runnable language get an `inert-` prefix, Dataview inline queries a zero-width
 * space. Everything else is escaped or turned into plain links. Reads the same; runs nothing.
 */
export function inertMarkdown(text: string): string {
  let fence: string | null = null;
  const lines = inertFile(text)
    .split('\n')
    .map((line) => {
      const m = /^(\s{0,3})(`{3,}|~{3,})([^\s`]*)(.*)$/.exec(line);
      if (fence) {
        if (m && m[2]![0] === fence[0] && m[2]!.length >= fence.length && !m[3] && !m[4]!.trim()) fence = null;
        return line;
      }
      if (m) {
        fence = m[2]!;
        const lang = m[3]!;
        return lang && RUNNABLE_LANG.test(lang) ? `${m[1]}${m[2]}inert-${lang}${m[4]}` : line;
      }
      // A reference definition ([x]: target) makes [text][x] a link: same rule as inline links.
      const def = /^(\s{0,3}\[[^\]\n]+\]:\s*<?)([A-Za-z][A-Za-z0-9+.-]*:)/.exec(line);
      if (def && !SAFE_SCHEME.test(def[2]!)) return `${def[1]}#unsafe-link`;
      return line
        .split(/(`+[^`]*`+)/)
        .map((part, i) => (i % 2 ? inertInlineCode(part) : inertProse(part)))
        .join('');
    });
  return lines.join('\n');
}

/** A single line of model text for a heading or a list item. */
export const inertLine = (text: string) => inertMarkdown(text.replace(/\s*\n\s*/g, ' '));

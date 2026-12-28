// What of a terminal goes into a message box.

/** The longest piece put into a message; the end of it is kept, where a failure stands. */
export const MOST_CHARS = 20_000;

/** The words of a terminal as a block in a message: its text can't close the block. */
export function terminalQuote(name: string, text: string): string {
  let body = text
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+$/gm, '')
    .replace(/^\n+|\n+$/g, '');
  const cut = body.length > MOST_CHARS;
  if (cut) {
    body = body.slice(-MOST_CHARS);
    body = body.slice(body.indexOf('\n') + 1);
  }
  const longest = Math.max(2, ...(body.match(/`+/g) ?? []).map((run) => run.length));
  const fence = '`'.repeat(longest + 1);
  return `From the terminal (${name}${cut ? ', the end of it' : ''}):\n\n${fence}\n${body}\n${fence}`;
}

// The part of a page I pointed at, as words in my message. The page chose its own names, so they stand in quotes,
// and I see all of it in the box before anything is sent.
import type { PreviewPick } from '../electron/shared/types';

const KINDS: Record<string, string> = {
  a: 'the link',
  button: 'the button',
  img: 'the picture',
  svg: 'the drawing',
  canvas: 'the drawing',
  video: 'the video',
  input: 'the field',
  textarea: 'the field',
  select: 'the list to pick from',
  label: 'the label',
  nav: 'the menu',
  header: 'the top of the page',
  footer: 'the bottom of the page',
  form: 'the form',
  table: 'the table',
  li: 'the list item',
  ul: 'the list',
  ol: 'the list',
  p: 'the text',
  span: 'the text',
  body: 'the whole page',
};
const ROLES: Record<string, string> = { button: 'the button', link: 'the link', img: 'the picture', tab: 'the tab' };

const quoted = (s: string) => `"${s.replace(/"/g, "'")}"`;

export function pickWords(p: PreviewPick, address: string): string {
  const button = p.tag === 'input' && /^(?:button|submit|reset)$/i.test(p.type);
  const kind = button
    ? 'the button'
    : (ROLES[p.role] ?? KINDS[p.tag] ?? (/^h[1-6]$/.test(p.tag) ? 'the heading' : 'the part'));
  const named = p.text ? ` ${quoted(p.text)}` : '';
  const under = p.heading && p.heading !== p.text ? ` under ${quoted(p.heading)}` : '';
  const at = [
    p.place,
    `${p.width} by ${p.height}`,
    p.shownAs === 'phone' ? 'shown as on a phone' : 'shown as on a computer',
  ];
  return `About ${kind}${named}${under} on ${address || p.page} (${at.filter(Boolean).join(', ')}):\n`;
}

// Text from outside put between tags for a model (a web page, another chat's answer, a plan): the
// text can't write its own closing tag, however it's spelled or nested. Escaped, never cut out:
// cutting `</a_<a_b>b>` once leaves a real tag behind. Pure.
export function defuse(text: string, ...tags: string[]): string {
  return text.replace(new RegExp(`<(\\s*/?\\s*)(?=(?:${tags.join('|')})\\b)`, 'gi'), '&lt;$1');
}

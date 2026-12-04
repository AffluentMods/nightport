// Tier 2 models (Codex) propose a handoff with one fixed last line after their spec:
//
//   PROPOSE_HANDOFF to=claude summary="<one line>"
//
// Only the last non-empty line of a reply counts, and only in exactly this form. The word in prose,
// in a code block, or anywhere but the last line is a normal message. Who proposes is always the
// chat's own model, never anything the line says. No Electron imports.

export interface Proposal {
  /** A model or a tier, as written: checked when the handoff is stored (10.4). */
  to: string;
  summary: string;
  /** The reply above the line: the spec or request. */
  body: string;
}

const LINE = /^PROPOSE_HANDOFF to=([A-Za-z0-9-]{1,40}) summary="([^"\r\n]{1,200})"$/;

export function parseProposal(reply: string): Proposal | null {
  const lines = reply.replace(/\r\n/g, '\n').split('\n');
  let last = lines.length - 1;
  while (last >= 0 && !lines[last]!.trim()) last--;
  if (last < 0) return null;
  const m = LINE.exec(lines[last]!.trim());
  if (!m) return null;
  const body = lines.slice(0, last).join('\n').trim();
  // A line that closes an open code fence is inside the block, not after it.
  if ((body.match(/^\s*(```|~~~)/gm) ?? []).length % 2 === 1) return null;
  const summary = m[2]!.trim();
  if (!summary) return null;
  return { to: m[1]!.toLowerCase(), summary, body: body || summary };
}

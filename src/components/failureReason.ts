/** Why a step failed, in one line. A browser step's answer comes fenced for the AI (electron/browser/protocol.ts):
 *  the line over the fence says nothing about the failure, so the reason is the first one inside it. */
export function failureReason(result: string | null | undefined): string {
  const text = (result ?? '').trim();
  const inside = /<browser_page>\n([\s\S]*?)(?:\n<\/browser_page>|$)/.exec(text)?.[1]?.trim();
  return (inside || text).split('\n', 1)[0]!.trim();
}

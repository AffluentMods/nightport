// The one topic of Help a question is about, for the button under its answer. No React.
import { type GuideTopic, searchGuide } from '../../../electron/shared/guide';

const ASKS =
  /^(?:how|where|what|why|which|when|who|can|could|does|do|is|are|show|explain|help|tell me (?:how|where|about))\b|\?\s*$/i;
/** Words of a question that say nothing about what it is about. */
const EMPTY = new Set(
  'about after again all and any are back can change changes could did does doing done explain find for from get have help here how into make mean nightport need now one open please see set should show some something start stop tell that the there these they turn thing things this use using want what when where which while who why will with work works would you your'.split(
    ' ',
  ),
);

/** Null when it isn't a question about the app, or no topic clearly is the one. */
export function helpFor(question: string): GuideTopic | null {
  const q = question.trim();
  if (q.length > 160 || !ASKS.test(q)) return null;
  const words = (q.toLowerCase().match(/[\p{L}\p{N}-]{3,}/gu) ?? []).filter((w) => !EMPTY.has(w));
  if (!words.length) return null;
  const said = words.map((w) => (w.length > 4 ? w.replace(/(?:ing|ed|es|s)$/, '') : w));
  const inTitle = (t: GuideTopic) => said.filter((w) => t.title.toLowerCase().includes(w)).length;
  // Every word that says something is one the topic goes by, not one somewhere in its steps.
  const [best] = searchGuide(q, 6)
    .filter((t) => said.every((w) => `${t.title} ${t.id} ${t.words}`.toLowerCase().includes(w)))
    .sort((x, y) => inTitle(y) - inTitle(x));
  return best ?? null;
}

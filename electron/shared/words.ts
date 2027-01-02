// The words this app uses that somebody may not know, each in one line. Help shows them, and puts the one that is
// asked for on top; Ask Nightport answers from them too.

export interface Word {
  word: string;
  means: string;
  /** How else people write it. */
  also?: readonly string[];
}

export const WORDS: readonly Word[] = [
  { word: 'Project', means: 'A folder on your computer that an AI may work in' },
  { word: 'Skill', means: 'Written steps that teach an AI one job' },
  { word: 'Tool', means: 'Something an AI can use besides your files, like a calendar or a browser', also: ['mcp', 'mcp server', 'tool server', 'plugin'] }, // prettier-ignore
  { word: 'Plan', means: 'What you pay an AI company each month', also: ['subscription'] },
  { word: 'API key', means: 'A password for paying by the message instead', also: ['api', 'key'] },
  {
    word: 'Token',
    means: 'A piece of a word. What an AI reads and writes is counted in these, and so is what it costs',
  },
  { word: 'Memory', means: 'How much of a chat the AI can still see', also: ['context', 'context window'] },
  { word: 'Lead', means: 'The AI that hands out work to the others', also: ['lead chat'] },
  { word: 'Helper', means: 'An AI that another AI starts for one part of its work', also: ['subagent', 'sub-agent', 'agent'] }, // prettier-ignore
  { word: 'Guides', means: 'Checked know-how your AIs look things up in', also: ['guide', 'knowledge pack'] },
  { word: 'Branch', means: 'A side copy of a project, where changes wait until you put them in', also: ['git branch'] },
  { word: 'Pull request', means: 'Changes offered to a project on GitHub, for somebody to look at before they go in', also: ['pr'] }, // prettier-ignore
  { word: 'Router', means: 'A service that reaches the AIs of many companies with one key, such as OpenRouter' },
  { word: 'Brain', means: 'The old name for what your AIs remember, the guides and the map of your work. They are in Library now' }, // prettier-ignore
];

/** What is left of "what does a token mean?" when the question is taken away. */
const ASKING =
  /^(?:please |so )?(?:what(?:'s|\u2019s|s)?|explain|define|tell me what)\b|\b(?:is|are|does|do|a|an|the|this|that|your|my|word|words|mean|means|meaning|stand|for|of|in|nightport|here|exactly)\b/gi;

const plain = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim();

/** The word somebody asks the meaning of, or just typed. Null when the question is about doing something. */
export function wordAsked(query: string): Word | null {
  const q = query.replace(/["?!.,]/g, ' ');
  const left = plain(plain(q).replace(ASKING, ' '));
  if (!left) return null;
  const forms = [left, left.replace(/s$/, '')];
  return WORDS.find((w) => [w.word, ...(w.also ?? [])].some((n) => forms.includes(plain(n)))) ?? null;
}

// ask_local: Claude and Codex hand a quick text job to the local model (Tier 1, Ollama on this PC),
// so their plans' limits go to the work only they can do. Shared by Claude's in-process tools and the
// stdio server Codex starts, so it imports nothing but Node. The local model sees only the prompt.
export const OLLAMA_LOCAL_URL = 'http://127.0.0.1:11434';
export const ASK_LOCAL_MAX = 20_000;
const ASK_TIMEOUT_MS = 180_000;

export const ASK_LOCAL_DESCRIPTION =
  "Hand a quick text job to the local model on the user's PC (Ollama: free, private, no usage limits): summarize, " +
  'reword, draft short text, sort or classify, pull fields out of text, translate. It sees only the prompt you ' +
  'give it, so put the text it needs in the prompt. It is a smaller model: check what it returns. ' +
  "Not for code changes or anything that needs this project's files.";

export const ASK_LOCAL_SYSTEM =
  'Another assistant handed you a quick job. Do exactly that job and answer directly, without preamble.';

/** The tool as MCP lists it (the stdio server). */
export const ASK_LOCAL_DEF = {
  name: 'ask_local',
  description: ASK_LOCAL_DESCRIPTION,
  inputSchema: {
    type: 'object',
    properties: { prompt: { type: 'string', description: 'The whole job, with any text it needs' } },
    required: ['prompt'],
    additionalProperties: false,
  },
};

export const MAKE_IMAGE_DESCRIPTION =
  "Make an image and save it in this chat's artifacts folder (never in the project). with: 'gemini' (Google's " +
  'Nano Banana: the best quality, for reference images before 3D work) or ' +
  "'local' (ComfyUI with Qwen-Image on the user's PC: free, slow the first time while it loads). Leave it out " +
  'to use Gemini when it has a key or is on this computer, else local. aspect: 1:1 (default), 4:3, 3:4, 16:9 or 9:16. Describe the ' +
  'picture fully in the prompt. Returns the saved file. Images only: there is no video maker yet. ' +
  'Gemini needs no API key: without one the picture is made on the Google plan Gemini is signed in with. That ' +
  "takes about a minute, one picture at a time, and counts toward the plan's limits. With a key it costs about 3 " +
  "cents. If it says that Gemini isn't signed in or the plan's limit is reached, tell the user so: don't go to the " +
  'Gemini website instead.';

/** make_image's input, as JSON Schema (MCP, Ollama's function parameters). */
export const MAKE_IMAGE_SCHEMA = {
  type: 'object',
  properties: {
    prompt: { type: 'string', description: 'What the image shows, in full' },
    with: { type: 'string', enum: ['gemini', 'local'], description: 'Who makes it' },
    aspect: { type: 'string', enum: ['1:1', '4:3', '3:4', '16:9', '9:16'] },
  },
  required: ['prompt'],
  additionalProperties: false,
};

/** ask_local and make_image as the models' tools reach them; each returns what the model reads. */
export interface LocalAiTools {
  ask(prompt: string, chatId?: number): Promise<string>;
  makeImage(o: {
    chatId: number;
    prompt: string;
    aspect?: string;
    with?: 'gemini' | 'local';
    by: string;
  }): Promise<string>;
}

export interface LocalAnswer {
  text: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
}

/** One answer from the local model. Thinking is off: these are quick jobs. */
export async function askLocal(
  o: { model: string; prompt: string; url?: string; signal?: AbortSignal },
  fetchImpl: typeof fetch = fetch,
): Promise<LocalAnswer> {
  const prompt = o.prompt.trim();
  if (!prompt) throw new Error('The prompt is empty.');
  if (prompt.length > ASK_LOCAL_MAX)
    throw new Error(`Keep the prompt under ${ASK_LOCAL_MAX.toLocaleString('en-US')} characters.`);
  const res = await fetchImpl(`${o.url ?? OLLAMA_LOCAL_URL}/api/chat`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    signal: o.signal ?? AbortSignal.timeout(ASK_TIMEOUT_MS),
    body: JSON.stringify({
      model: o.model,
      stream: false,
      think: false,
      messages: [
        { role: 'system', content: ASK_LOCAL_SYSTEM },
        { role: 'user', content: prompt },
      ],
    }),
  });
  if (!res.ok) throw new Error(`Ollama answered ${res.status}. Is it running?`);
  const body = (await res.json()) as {
    message?: { content?: string };
    prompt_eval_count?: number;
    eval_count?: number;
  };
  return {
    text: (body.message?.content ?? '').trim(),
    model: o.model,
    inputTokens: body.prompt_eval_count ?? 0,
    outputTokens: body.eval_count ?? 0,
  };
}

/** The first model Ollama lists, or null when it has none or isn't running. */
export async function firstLocalModel(url = OLLAMA_LOCAL_URL, fetchImpl: typeof fetch = fetch): Promise<string | null> {
  try {
    const r = await fetchImpl(`${url}/api/tags`, { signal: AbortSignal.timeout(3000) });
    if (!r.ok) return null;
    const b = (await r.json()) as { models?: { name?: string }[] };
    return b.models?.[0]?.name ?? null;
  } catch {
    return null;
  }
}

/** What the asking model reads: who answered, and that it's a draft to check. */
export const localAnswerText = (a: LocalAnswer) =>
  `The local model (${a.model}) answered. It is a smaller model, so check this before relying on it:\n\n${a.text || '(it returned nothing)'}`;

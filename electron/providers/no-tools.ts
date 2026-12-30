// Does a refused request say that the model or its server takes no tools at all? Only then is asking
// again without them right: any other bad request would fail the same way, or hide what is wrong.
// The servers have no shared code for it, so this goes by their words, and strictly: a tool with a bad
// schema, tool_choice, parallel calls or tools together with some other option are not this. What a
// server said is only judged here. It is never shown, stored or logged. No Electron imports.

/** The statuses servers refuse it with (llama.cpp says 500, OpenRouter 404). */
const STATUSES = new Set([400, 404, 422, 500, 501]);
/** More of an error than this isn't read. */
export const MAX_ERROR_BYTES = 64 * 1024;

export const mayMeanNoTools = (status: number): boolean => STATUSES.has(status);

const Q = '["\'`]?';
/** Tools as such: "tools", "tool use", "tool calling", "function calling". Not "tool_choice". */
const TOOLS = `(?:tools|tool[ _-]?(?:use|usage|calls?|calling)|function[ _-]?call(?:s|ing)?)`;
/** ... this model, that endpoint. */
const WHICH = '[^.,;\\n]{0,80}\\b(?:models?|endpoint|provider|deployment|server)\\b';
/** After "does not support tools": not a part of them, and not only together with something else. */
const WHOLE =
  `(?![\\w\\[]|\\.\\w)(?!${Q}\\s*(?:and|when|while|if|unless|together|combined|of type|named|larger|longer)\\b)` +
  `(?!${Q}\\s+(?:with|in|on|for|by)\\b(?!${WHICH}))`;
/** After "tools are not supported": the end, or for which model or server. */
const HERE = `(?=\\s*(?:$|[.,;:!"'\`)\\]}\\n]|(?:with|for|by|on)\\b${WHICH}))`;

const SAYS_SO = [
  // Ollama: "<model> does not support tools". LiteLLM: "does not support parameters: ['tools']".
  new RegExp(
    `\\b(?:does not|doesn['’]t|do not|don['’]t|cannot|can['’]t) (?:currently |yet )?support (?:the )?(?:use of )?(?:parameters?:? )?\\[?${Q}${TOOLS}${WHOLE}`,
    'i',
  ),
  // OpenAI: "'tools' is not supported with this model". Gemini: "Function calling is not enabled for models/...".
  new RegExp(
    `(?:^|[^\\w.\\]-])(?<!\\bparallel )(?<!\\bstreaming )${Q}${TOOLS}${Q} (?:is|are) (?:not (?:currently |yet )?(?:supported|enabled|available)|unsupported)${HERE}`,
    'i',
  ),
  // OpenRouter: "No endpoints found that support tool use."
  new RegExp(`\\bno (?:endpoints?|providers?|models?)\\b[^.\\n]{0,40} that supports? ${TOOLS}${WHOLE}`, 'i'),
  // The parameter itself is unknown: "Unrecognized request argument supplied: tools".
  new RegExp(
    `\\b(?:unsupported|unrecogni[sz]ed|unknown) (?:request )?(?:parameter|argument|field)s?(?: supplied)?:? ${Q}tools${WHOLE}`,
    'i',
  ),
  // vLLM and llama.cpp, started without it.
  /\btool choice requires --enable-auto-tool-choice\b/i,
  /\btools param requires --jinja\b/i,
];

/** Where servers put what went wrong. Nothing else is read: some send my own words back beside it. */
const KEYS = ['error', 'message', 'detail', 'msg', 'metadata', 'raw'];

type Json = Record<string, unknown>;

/** The error says a "tools" field isn't one it takes. */
function namesTools(o: Json): boolean {
  if (o.param === 'tools' && (o.code === 'unsupported_parameter' || o.code === 'unknown_parameter')) return true;
  return o.type === 'extra_forbidden' && Array.isArray(o.loc) && o.loc.at(-1) === 'tools';
}

function judge(v: unknown, depth: number): boolean {
  if (depth > 8) return false;
  if (typeof v === 'string') {
    // OpenRouter passes the provider's own answer on as text in metadata.raw.
    if (/^\s*(?:\{|\[\s*[{"])/.test(v)) {
      try {
        return judge(JSON.parse(v), depth + 1);
      } catch {
        // Cut off halfway: my own words may be anywhere in it.
        return false;
      }
    }
    return SAYS_SO.some((r) => r.test(v.slice(0, 4000)));
  }
  if (Array.isArray(v)) return v.slice(0, 20).some((x) => judge(x, depth + 1));
  if (!v || typeof v !== 'object') return false;
  return namesTools(v as Json) || KEYS.some((k) => judge((v as Json)[k], depth + 1));
}

/** Whether this refusal, status and body, clearly says that tools aren't taken. */
export const saysNoTools = (status: number, body: string): boolean => mayMeanNoTools(status) && judge(body, 0);

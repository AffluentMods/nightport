// Test builds only (fake providers): Gemini, ComfyUI and Ollama answer here, without the network, so
// the end-to-end tests can make images and ask the local model. Never used by the packaged app.
const PNG =
  'iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAAFklEQVR4nGPQsKkgCTGMahjVMHw1AACmwNwBxMukcwAAAABJRU5ErkJggg==';

const json = (v: unknown, status = 200) =>
  new Response(JSON.stringify(v), { status, headers: { 'content-type': 'application/json' } });

export function fakeLocalFetch(): typeof fetch {
  return async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (url.startsWith('https://generativelanguage.googleapis.com/')) {
      const key = new Headers(init?.headers).get('x-goog-api-key') ?? '';
      if (key.startsWith('bad'))
        return json({ error: { message: 'API key not valid. Please pass a valid API key.' } }, 400);
      if (url.includes('/models?'))
        return json({
          models: [
            { name: 'models/gemini-nano-banana-2.1', supportedGenerationMethods: ['generateContent'] },
            { name: 'models/gemini-3-pro-image', supportedGenerationMethods: ['generateContent'] },
            { name: 'models/gemini-3-flash', supportedGenerationMethods: ['generateContent'] },
          ],
        });
      if (url.includes(':generateContent'))
        return json({
          candidates: [
            { content: { parts: [{ text: 'Here it is.' }, { inlineData: { mimeType: 'image/png', data: PNG } }] } },
          ],
        });
    }
    if (url.startsWith('http://127.0.0.1:8188/')) {
      if (url.endsWith('/system_stats')) return json({ system: {} });
      if (url.endsWith('/prompt')) return json({ prompt_id: 'fake-1' });
      if (url.includes('/history/'))
        return json({
          'fake-1': {
            status: { status_str: 'success', completed: true },
            outputs: { '9': { images: [{ filename: 'image_00001_.png', subfolder: 'nightport', type: 'output' }] } },
          },
        });
      if (url.includes('/view?'))
        return new Response(Buffer.from(PNG, 'base64'), { headers: { 'content-type': 'image/png' } });
    }
    if (url.startsWith('http://127.0.0.1:11434/')) {
      if (url.endsWith('/api/tags')) return json({ models: [{ name: 'fake-local' }] });
      if (url.endsWith('/api/chat')) {
        const body = JSON.parse(String(init?.body ?? '{}')) as { messages?: { content?: string }[] };
        const last = body.messages?.at(-1)?.content ?? '';
        if (last.includes('Reply with the title only'))
          return json({ message: { content: '"Uploader retry plan."' }, prompt_eval_count: 30, eval_count: 4 });
        return json({
          message: { content: `Local answer: ${last.slice(0, 80)}` },
          prompt_eval_count: 12,
          eval_count: 6,
        });
      }
    }
    return new Response('not found', { status: 404 });
  };
}

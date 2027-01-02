import { afterEach, describe, expect, it, vi } from 'vitest';
import { MODELS } from '../../../electron/free-ai/catalog';
import { OllamaProvider } from '../../../electron/providers/ollama';
import type { FreeAiChoice, FreeAiStatus } from '../../../electron/shared/free-ai';
import { aboutSize, firstPick, fitTag, progressWords, shortState, soFar, timeLeft } from '../../../src/freeai/words';

const choice = (o: Partial<FreeAiChoice> = {}): FreeAiChoice => ({
  size: 'small',
  model: 'm',
  name: 'M',
  download: 6.4e9,
  disk: 7e9,
  fit: 'fits',
  why: 'why',
  installed: false,
  ...o,
});
const status = (o: Partial<FreeAiStatus> = {}): FreeAiStatus => ({
  state: 'working',
  size: 'small',
  step: 'model',
  received: 1.9e9,
  total: 5e9,
  secondsLeft: 360,
  problem: null,
  program: 'none',
  version: null,
  newer: null,
  choices: [],
  ...o,
});

describe('the words of the free AI', () => {
  it('says how far it is', () => {
    expect(soFar(1.9e9, 5e9)).toBe('1.9 of 5 GB');
    expect(soFar(3e8, 5e9)).toBe('300 MB of 5 GB');
    expect(soFar(0, 5e9)).toBe('0 of 5 GB');
    expect(soFar(12.3e9, 19.6e9)).toBe('12 of 20 GB');
  });

  it('says that it wakes up, and that only the first time is slow', () => {
    expect(progressWords(status({ step: 'wake' }))).toMatchObject({ right: 'Waking it up' });
    expect(progressWords(status({ step: 'wake' })).note).toContain('a few minutes');
    expect(shortState(status({ step: 'wake' }))).toBe('Waking it up');
  });

  it('says how long it takes, and nothing while that is unknown', () => {
    expect(timeLeft(null)).toBe('');
    expect(timeLeft(20)).toBe('Less than a minute left');
    expect(timeLeft(61)).toBe('About 1 minute left');
    expect(timeLeft(360)).toBe('About 6 minutes left');
    expect(timeLeft(7200)).toBe('About 2 hours left');
  });

  it('says for each size what it takes, or what is missing', () => {
    expect(aboutSize(choice())).toBe('About 6 GB. Fits most computers');
    expect(aboutSize(choice({ fit: 'room', why: 'Needs 8 GB free' }))).toBe('About 6 GB. Needs 8 GB free');
    expect(aboutSize(choice({ installed: true }))).toBe('Takes 7 GB');
    expect(fitTag(choice({ fit: 'weak' }), 'PC').text).toBe('Too big for this PC');
    expect(fitTag(choice({ fit: 'weak', installed: true }), 'PC').text).toBe('On this PC');
  });

  it('begins with a size that can be had', () => {
    const large = choice({ size: 'large' });
    expect(firstPick([choice(), large])).toBe('small');
    expect(firstPick([choice({ fit: 'slow' }), large])).toBe('small');
    expect(firstPick([choice({ fit: 'room' }), large])).toBe('large');
    expect(firstPick([choice(), { ...large, installed: true }])).toBe('large');
    expect(firstPick([choice({ fit: 'weak' }), { ...large, fit: 'weak' }])).toBeNull();
  });

  it('says what goes on', () => {
    expect(progressWords(status())).toMatchObject({ left: '1.9 of 5 GB', right: 'About 6 minutes left' });
    expect(progressWords(status({ state: 'waiting' })).right).toBe('Waiting for the internet');
    expect(progressWords(status({ step: 'check' })).right).toBe('Checking the download');
    expect(shortState(status())).toBe('Downloading, 1.9 of 5 GB. About 6 minutes left');
    expect(shortState(status({ state: 'paused' }))).toBe('Paused, 1.9 of 5 GB');
  });
});

describe('asking a local model', () => {
  afterEach(() => vi.unstubAllGlobals());
  const asked = async (model: string) => {
    const bodies: Record<string, unknown>[] = [];
    vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body)) as Record<string, unknown>;
      bodies.push(body);
      return new Response(`${JSON.stringify({ message: { content: 'Hello.' }, done: true })}\n`);
    });
    const ollama = new OllamaProvider();
    await ollama.complete({ messages: [{ role: 'user', content: 'Hi' }], model });
    await ollama.oneShot('Hi', { model });
    return bodies.map((b) => b.think);
  };

  it('has the free ones answer at once, and leaves every other model as it is', async () => {
    expect(await asked(MODELS.small.model)).toEqual([false, false]);
    expect(await asked('somebody/else:7b')).toEqual([undefined, undefined]);
  });
});

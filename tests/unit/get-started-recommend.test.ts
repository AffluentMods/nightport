import { describe, expect, it } from 'vitest';
import {
  EMPTY_INVENTORY,
  availableProviders,
  describeInventory,
  recommend,
  setupPrompt,
  type Inventory,
} from '../../src/getStarted/recommend';

const inv = (over: Partial<Inventory>): Inventory => ({ ...EMPTY_INVENTORY, ...over });

describe('Get Started recommendations', () => {
  it('with nothing that can answer, says so and points at Connections', () => {
    const r = recommend(EMPTY_INVENTORY);
    expect(r.roles).toEqual([]);
    expect(r.matrix).toEqual({});
    expect(r.steps[0]).toMatchObject({ key: 'connect', target: 'connections' });
  });

  it('the full stack splits the work and sends reviews to another family than the builder', () => {
    const r = recommend(
      inv({ claudeCli: true, codexCli: true, geminiCli: true, ollamaModels: ['qwen3:14b', 'gemma3:27b'] }),
    );
    const by = Object.fromEntries(r.roles.map((x) => [x.key, x.provider]));
    expect(by).toEqual({ builder: 'claude', research: 'gemini', review: 'codex', routine: 'ollama' });
    expect(r.matrix.coding?.[0]).toEqual({ provider: 'claude', model: null });
    expect(r.matrix.boilerplate?.[0]).toEqual({ provider: 'ollama', model: 'qwen3:14b' });
    expect(r.roles.find((x) => x.key === 'routine')?.who).toBe('Ollama (qwen3:14b)');
  });

  it('only lists providers that can answer in every ranking', () => {
    const r = recommend(inv({ claudeCli: true, ollamaModels: ['llama3.3:70b'] }));
    for (const ranking of Object.values(r.matrix)) {
      for (const ref of ranking!) expect(['claude', 'ollama']).toContain(ref.provider);
    }
    expect(r.matrix.security_review?.map((x) => x.provider)).toEqual(['claude']);
  });

  it('one provider does everything and the summary says to add a second later', () => {
    const r = recommend(inv({ geminiCli: true }));
    expect(new Set(r.roles.map((x) => x.provider))).toEqual(new Set(['gemini']));
    expect(r.summary).toContain('Everything goes to Gemini');
    expect(r.roles.find((x) => x.key === 'review')?.why).toContain('second model');
  });

  it('a Max, Ultra or Team plan without an Anthropic key gets the API credits tip; Pro and a saved key do not', () => {
    expect(recommend(inv({ claudePlan: 'max', claudeCli: true })).creditsTip).toBe('$100 a month');
    expect(recommend(inv({ claudePlan: 'ultra' })).creditsTip).toBe('$200 a month');
    expect(recommend(inv({ claudePlan: 'team' })).creditsTip).toContain('pooled up to $500');
    expect(recommend(inv({ claudePlan: 'pro', claudeCli: true })).creditsTip).toBeNull();
    expect(recommend(inv({ claudePlan: 'max', claudeKey: true })).creditsTip).toBeNull();
  });

  it('Roblox focus or the Roblox preset adds the Studio MCP and Assets steps', () => {
    const keys = (r: ReturnType<typeof recommend>) => r.steps.map((s) => s.key);
    expect(keys(recommend(inv({ claudeCli: true, focus: ['roblox'] })))).toEqual(['roblox', 'assets']);
    expect(keys(recommend(inv({ claudeCli: true }), { appName: 'DemoApp', robloxMode: true }))).toEqual([
      'roblox',
      'assets',
    ]);
    expect(keys(recommend(inv({ claudeCli: true })))).toEqual([]);
  });

  it('availableProviders reads CLIs, an Anthropic key and local models', () => {
    expect(availableProviders(inv({ claudeKey: true, ollamaModels: ['x'] }))).toEqual(['claude-api', 'ollama']);
  });
});

describe('the copy-paste setup prompt', () => {
  it('names the stack, the connect command and both setup tools, and forbids keys', () => {
    const p = setupPrompt({
      inv: inv({ claudePlan: 'max', claudeCli: true, focus: ['roblox'] }),
      connectCommand: 'claude mcp add nightport -- node server.cjs',
      clientName: 'claude',
    });
    expect(p).toContain('What I have: Claude Max; Claude Code signed in; mostly Roblox games.');
    expect(p).toContain('claude mcp add nightport -- node server.cjs');
    expect(p).toContain('get_setup_state');
    expect(p).toContain('propose_setup');
    expect(p).toContain('Never ask me for an API key');
    expect(p).not.toMatch(new RegExp('[\u2013\u2014]'));
  });

  it('without a stack, asks the other AI to find out first', () => {
    const p = setupPrompt({ inv: null, connectCommand: '{}', clientName: 'other' });
    expect(p).toContain('First ask me which AI plans');
    expect(p).toContain('Add this to your MCP settings');
    expect(describeInventory(EMPTY_INVENTORY)).toBe('nothing set up yet');
  });
});

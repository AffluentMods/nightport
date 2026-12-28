// The site's side of "Report this answer" in the phone app: what it takes, and the mail it makes.
import { describe, expect, it, vi } from 'vitest';
// @ts-expect-error plain ESM site module
import { MAX_BODY, parseReport, REASONS, reportMail, takeReport } from '../../site/src/lib/report.js';

const good = {
  reason: 'harmful',
  answer: 'Do this.',
  note: 'Bad idea',
  model: 'demo-1',
  provider: 'Ollama',
  app: '1.0.0 android',
};

describe('a reported answer', () => {
  it('is taken with a reason and the answer, and nothing else is needed', () => {
    expect(parseReport(good)).toEqual(good);
    expect(parseReport({ reason: 'other', answer: 'x' })).toEqual({
      reason: 'other',
      answer: 'x',
      note: '',
      model: '',
      provider: '',
      app: '',
    });
  });

  it('is refused without either, or with a reason we do not know', () => {
    for (const bad of [
      null,
      'x',
      [],
      {},
      { ...good, answer: '  ' },
      { ...good, answer: 5 },
      { ...good, reason: 'toString' },
      { ...good, reason: 'nope' },
    ]) {
      expect(parseReport(bad)).toBeNull();
    }
  });

  it('is cut to a size a mail can hold, and a name stays on its line', () => {
    const r = parseReport({
      ...good,
      answer: 'a'.repeat(50_000),
      note: 'n'.repeat(5_000),
      model: 'm\r\nBcc: someone@example.com\n' + 'x'.repeat(500),
    })!;
    expect(r.answer).toHaveLength(20_000);
    expect(r.note).toHaveLength(1_000);
    expect(r.model).toHaveLength(120);
    expect(r.model).not.toMatch(/[\r\n]/);
  });

  it('says why, which model and the answer, in plain text', () => {
    const m = reportMail(parseReport(good)!);
    expect(m.subject).toBe('Nightport: an AI answer was reported (Harmful or dangerous)');
    for (const part of ['Model: demo-1', 'Provider: Ollama', 'Bad idea', 'Do this.']) expect(m.text).toContain(part);
    expect(Object.keys(REASONS)).toEqual(['harmful', 'hateful', 'sexual', 'misleading', 'other']);
  });
});

describe('the address it goes to', () => {
  const call = async (init: { body?: string; type?: string; env?: Record<string, unknown> }) => {
    const request = new Request('https://example.com/app/report', {
      method: 'POST',
      headers: { 'content-type': init.type ?? 'application/json', 'cf-connecting-ip': '192.0.2.7' },
      body: init.body ?? JSON.stringify(good),
    });
    return (await takeReport(request, init.env)) as Response;
  };
  const mail = () => ({ REPORTS: { send: vi.fn(async (_: unknown) => ({})) }, REPORT_TO: 'owner@example.com' });

  it('mails the report, and the mail holds nothing about who sent it', async () => {
    const env = mail();
    expect((await call({ env })).status).toBe(200);
    expect(env.REPORTS.send).toHaveBeenCalledTimes(1);
    const sent = env.REPORTS.send.mock.calls[0]![0] as Record<string, unknown>;
    expect(sent['to']).toBe('owner@example.com');
    expect(JSON.stringify(sent)).not.toContain('192.0.2.7');
  });

  it('says so when it is not set up, when it is too much, too long, or not a report, or the mail fails', async () => {
    expect((await call({})).status).toBe(503);
    expect((await call({ env: { REPORTS: mail().REPORTS } })).status).toBe(503);
    expect((await call({ env: { ...mail(), REPORT_LIMIT: { limit: async () => ({ success: false }) } } })).status).toBe(
      429,
    );
    expect((await call({ env: mail(), type: 'text/plain' })).status).toBe(415);
    expect((await call({ env: mail(), body: '{' })).status).toBe(400);
    expect((await call({ env: mail(), body: `"${'x'.repeat(MAX_BODY)}"` })).status).toBe(413);
    const failing = {
      ...mail(),
      REPORTS: {
        send: async () => {
          throw new Error('no');
        },
      },
    };
    expect((await call({ env: failing })).status).toBe(502);
  });
});

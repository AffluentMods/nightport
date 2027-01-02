import { describe, expect, it } from 'vitest';
import {
  REDACTION_MARK,
  REDACTION_PATTERNS,
  providerDetail,
  redactText,
  redactValue,
} from '../../electron/store/redact';

// Fake secrets are assembled at runtime so no secret-shaped string sits in the repo.
const fake = {
  anthropic: 'sk-ant-' + 'api03-' + 'a1B2'.repeat(8),
  openai: 'sk-' + 'proj-' + 'Z9y8'.repeat(9),
  github: 'ghp_' + 'A1b2'.repeat(10),
  google: 'AIza' + 'Sy'.repeat(17) + 'Q',
  aws: 'AKIA' + 'ABCDEFGH12345678',
  slack: 'xoxb-' + '1234567890-abcdef',
  private_key: [
    '-----BEGIN RSA PRIVATE KEY-----',
    'MIIEpAIBAAKCAQEA' + 'x'.repeat(40),
    '-----END RSA PRIVATE KEY-----',
  ].join('\n'),
  bearer: 'Authorization: Bearer ' + 'a1B2.'.repeat(8),
  crew_key: 'NIGHTPORT_CREW_KEY=' + 'f272d7ae'.repeat(6),
  browser_pairing: 'nightport-browser:' + '51234:' + 'AbC-dEf_'.repeat(4),
  assignment: 'api_key = "' + 'f00dBabe'.repeat(3) + '"',
} as const;

describe('redaction', () => {
  it('has a test case for every pattern', () => {
    expect(Object.keys(fake).sort()).toEqual(REDACTION_PATTERNS.map(([name]) => name).sort());
  });

  for (const [name, secret] of Object.entries(fake)) {
    it(`redacts a planted ${name} secret`, () => {
      const r = redactText(`before ${secret} after`);
      expect(r.redacted).toBe(true);
      expect(r.value).toContain(REDACTION_MARK);
      expect(r.value).not.toContain(secret);
      expect(r.value.startsWith('before ')).toBe(true);
    });
  }

  it('redacts two private keys and keeps the paragraph between them', () => {
    const text = `${fake.private_key}\n\nThis paragraph explains the deploy and must survive.\n\n${fake.private_key.replace('RSA ', 'EC ')}`;
    const r = redactText(text);
    expect(r.value.match(/\[REDACTED\]/g)).toHaveLength(2);
    expect(r.value).toContain('This paragraph explains the deploy and must survive.');
  });

  it.each([
    'token = getToken()',
    'password: str',
    'api_key=os.environ["X"]',
    'self.access_token_provider',
    'const secret = loadSecretFromVault(name);',
    'Authorization: Bearer YOUR_ACCESS_TOKEN',
    'headers.Authorization = `Bearer ${token}`',
    "env_vars: ['NIGHTPORT_CREW_KEY']",
  ])('leaves code alone: %s', (code) => {
    const r = redactText(code);
    expect(r.redacted).toBe(false);
    expect(r.value).toBe(code);
  });

  it.each([
    (k: string) => `{"name":"NIGHTPORT_CREW_KEY","value":"${k}"}`,
    (k: string) => `mcp_servers.switchboard.env.NIGHTPORT_CREW_KEY="${k}"`,
    (k: string) => JSON.stringify({ env: JSON.stringify({ NIGHTPORT_CREW_KEY: k }) }),
  ])("a chat's key on the pipe goes, however it is written (%#)", (written) => {
    const key = '0a1b2c3d'.repeat(6);
    expect(redactText(written(key)).value).not.toContain(key);
  });

  it('redacts strings nested in JSON values and reports it', () => {
    const r = redactValue({ command: `curl -H "x-api-key: ${fake.anthropic}"`, list: [1, fake.github], n: null });
    expect(r.redacted).toBe(true);
    expect(JSON.stringify(r.value)).not.toContain(fake.anthropic);
    expect(JSON.stringify(r.value)).not.toContain(fake.github);
    expect((r.value as { n: unknown }).n).toBeNull();
  });

  it("shows a provider's own words without the key the request carried, cut only after that", () => {
    // A key of a home server looks like nothing in particular: it is known because the request had it.
    expect(providerDetail('got  header:\n Bearer made-up-key', 'made-up-key')).toBe('got header: Bearer [REDACTED]');
    expect(providerDetail(`got ${fake.anthropic}`, null)).toBe('got [REDACTED]');
    const long = providerDetail(`${'x'.repeat(192)} made-up-key and more`, 'made-up-key');
    expect(long).toHaveLength(200);
    expect(long).not.toContain('made');
    expect(providerDetail('Invalid file format.', '')).toBe('Invalid file format.');
  });

  it('is stable when called repeatedly (global regex state is reset)', () => {
    expect(redactText(fake.aws).redacted).toBe(true);
    expect(redactText(fake.aws).redacted).toBe(true);
  });
});

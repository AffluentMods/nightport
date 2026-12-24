import { describe, expect, it } from 'vitest';
import { trustSystemCertificates } from '../../electron/tls-trust';

// The main process trusts what the computer trusts: the system's roots join Node's defaults once,
// without repeats, and nothing breaks where the API is missing or the store can't be read.

describe('trusting the system certificates', () => {
  it("adds the system's roots that Node doesn't have, keeping its own", () => {
    let set: string[] | null = null;
    const n = trustSystemCertificates({
      getCACertificates: (type) => (type === 'system' ? ['B', 'C\n', 'HOME-CA'] : ['A', 'B', 'C']),
      setDefaultCACertificates: (certs) => (set = certs),
    });
    expect(n).toBe(1);
    expect(set).toEqual(['A', 'B', 'C', 'HOME-CA']);
  });

  it('leaves things alone when there is nothing new, the API is missing, or the store fails', () => {
    let calls = 0;
    expect(
      trustSystemCertificates({ getCACertificates: () => ['A'], setDefaultCACertificates: () => void calls++ }),
    ).toBe(0);
    expect(calls).toBe(0);
    expect(trustSystemCertificates({})).toBe(0);
    expect(
      trustSystemCertificates({
        getCACertificates: () => {
          throw new Error('store unreadable');
        },
        setDefaultCACertificates: () => void calls++,
      }),
    ).toBe(0);
    expect(calls).toBe(0);
  });
});

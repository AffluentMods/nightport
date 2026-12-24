// The main process trusts the certificates this computer trusts. Node's own fetch (MCP servers,
// their OAuth, the relay to them, the account service) only knew Node's bundled list, and our
// EnableNodeOptionsEnvironmentVariable fuse makes Electron ignore NODE_EXTRA_CA_CERTS. So a server
// behind a private CA (a homelab's own root, in the Windows store) failed with "fetch failed".
// Adding the system's roots to Node's defaults fixes every TLS connection the main process makes.
import tls from 'node:tls';

type CaApi = {
  getCACertificates?(type?: 'default' | 'system' | 'bundled' | 'extra'): string[];
  setDefaultCACertificates?(certs: string[]): void;
};

/** Adds the system's trusted roots to Node's defaults. Returns how many were added (0 when unsupported). */
export function trustSystemCertificates(api: CaApi = tls as unknown as CaApi): number {
  if (typeof api.getCACertificates !== 'function' || typeof api.setDefaultCACertificates !== 'function') return 0;
  try {
    const current = api.getCACertificates('default');
    const known = new Set(current.map((c) => c.trim()));
    const added = api.getCACertificates('system').filter((c) => !known.has(c.trim()));
    if (added.length) api.setDefaultCACertificates([...current, ...added]);
    return added.length;
  } catch {
    // A store that can't be read leaves Node's own list as it was.
    return 0;
  }
}

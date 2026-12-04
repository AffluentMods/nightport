// Phone access as Settings sees it: on or off, the address, the paired phones, pairing a new one.
// It listens on one address of the PC, the one I pick: a LAN address when my phone's VPN routes
// into the network (a self-hosted Tailscale with a subnet router, no Tailscale on the PC), or the
// PC's own Tailscale address (the default, when nothing is picked). Checked again every minute, as
// addresses come and go. No Electron imports.
import os from 'node:os';
import QRCode from 'qrcode';
import type { Logger } from '../log';
import type { RemotePairing, RemoteStatus } from '../shared/types';
import { UserError } from '../store/repo';
import { Devices, type Device, DEVICES_KEY } from './devices';
import { RemoteServer, type RemoteCall } from './server';
import { REMOTE_PORT, listenAddress, parseProxyUrl, pcAddresses } from './wire';

export const REMOTE_KEY = 'remoteAccess';

interface Settings {
  getSetting<T>(key: string, fallback: T): T;
  setSetting(key: string, value: unknown): void;
}

export interface RemoteServiceDeps {
  settings: Settings;
  call: RemoteCall;
  rendererRoot: string | null;
  log: Logger;
  /** Shown on the PC when a phone first connects. */
  notify(title: string, body: string): void;
  /** Settings is open and should redraw (a phone connected or left). */
  changed?(): void;
  /** For tests: the address to listen on instead of the Tailscale one, and the port. */
  hostOverride?: string;
  /** For tests: the PC's network adapters (os.networkInterfaces()). */
  interfaces?: () => ReturnType<typeof os.networkInterfaces>;
  port?: number;
}

const RECHECK_MS = 60_000;

export class RemoteService {
  readonly devices: Devices;
  private readonly server: RemoteServer;
  private timer: NodeJS.Timeout | null = null;
  private problem: string | null = null;
  private busy: Promise<void> = Promise.resolve();

  constructor(private readonly deps: RemoteServiceDeps) {
    this.devices = new Devices({
      load: () => deps.settings.getSetting<Device[]>(DEVICES_KEY, []),
      save: (list) => deps.settings.setSetting(DEVICES_KEY, list),
    });
    this.server = new RemoteServer({
      call: deps.call,
      devices: this.devices,
      rendererRoot: deps.rendererRoot,
      log: deps.log,
      onFirstConnect: (device) => {
        deps.notify(
          'A phone connected to Nightport',
          `${device.name} can now use Nightport. Remove it in Settings if that wasn't you.`,
        );
        deps.changed?.();
      },
    });
  }

  private get saved(): { enabled?: boolean; listen?: string | null; proxy?: string | null } {
    return this.deps.settings.getSetting<{ enabled?: boolean; listen?: string | null; proxy?: string | null }>(
      REMOTE_KEY,
      {},
    );
  }

  /** The https address a reverse proxy serves Nightport under for the phone; null: none. */
  get proxy(): string | null {
    return this.saved.proxy ?? null;
  }

  /**
   * Sets (or, with null, clears) the HTTPS address the phone uses through my reverse proxy. Pairing
   * codes then point there, and requests naming it are let in.
   */
  setProxy(text: string | null): RemoteStatus {
    let proxy: string | null = null;
    if (text !== null && text.trim()) {
      const p = parseProxyUrl(text);
      if ('error' in p) throw new UserError(p.error);
      proxy = p.origin;
    }
    this.deps.settings.setSetting(REMOTE_KEY, { ...this.saved, proxy });
    this.server.proxyHost = proxy ? new URL(proxy).host.toLowerCase() : null;
    this.deps.log.info('remote_proxy_set', { proxy });
    return this.status();
  }

  get enabled(): boolean {
    return this.saved.enabled === true;
  }

  /** The address I picked to listen on; null: the PC's Tailscale address. */
  get listen(): string | null {
    return this.saved.listen ?? null;
  }

  private interfaces() {
    return (this.deps.interfaces ?? os.networkInterfaces)();
  }

  async setListen(listen: string | null): Promise<RemoteStatus> {
    if (listen !== null && !pcAddresses(this.interfaces()).some((a) => a.address === listen))
      throw new UserError("This PC doesn't have that address.");
    this.deps.settings.setSetting(REMOTE_KEY, { ...this.saved, listen });
    this.deps.log.info('remote_listen_set', { listen });
    await this.schedule(() => this.sync());
    return this.status();
  }

  /** Starts listening if phone access is on. Called once at startup. */
  start(): void {
    this.server.proxyHost = this.proxy ? new URL(this.proxy).host.toLowerCase() : null;
    if (this.enabled) this.schedule(() => this.sync());
  }

  async setEnabled(enabled: boolean): Promise<RemoteStatus> {
    this.deps.settings.setSetting(REMOTE_KEY, { ...this.saved, enabled });
    this.deps.log.info('remote_enabled', { enabled });
    await this.schedule(() => this.sync());
    return this.status();
  }

  /** Sends a window event to the phones too. */
  broadcast(channel: string, payload: unknown): void {
    this.server.broadcast(channel, payload);
  }

  async stop(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    await this.server.stop();
  }

  status(): RemoteStatus {
    const connected = new Set(this.server.connectedDevices());
    return {
      enabled: this.enabled,
      address: this.server.listening ? `http://${this.server.host}:${this.server.port}` : null,
      problem: this.enabled ? this.problem : null,
      listen: this.listen,
      proxy: this.proxy,
      addresses: pcAddresses(this.interfaces()),
      devices: this.devices.list().map((d) => ({ ...d, connected: connected.has(d.id) })),
    };
  }

  async pair(name: string): Promise<RemotePairing> {
    if (!this.server.listening) throw new UserError(this.problem ?? 'Turn phone access on first.');
    const { device, key } = this.devices.pair(name);
    // The key goes after #, which the browser never sends to a server, so it isn't in any log.
    // Through my reverse proxy (HTTPS) when there is one, else straight to the PC.
    const base = this.proxy ?? `http://${this.server.host}:${this.server.port}`;
    const link = `${base}/#pair=${key}`;
    const qr = await QRCode.toString(link, { type: 'svg', errorCorrectionLevel: 'M', margin: 2 });
    this.deps.log.info('remote_pair_started', { device: device.id });
    return { link, qrSvg: qr, device };
  }

  revoke(id: string): RemoteStatus {
    if (!this.devices.revoke(id)) throw new UserError('That phone is no longer paired.');
    this.server.disconnect(id);
    this.deps.log.info('remote_revoked', { device: id });
    return this.status();
  }

  /** Runs one start/stop at a time. */
  private schedule(fn: () => Promise<void>): Promise<void> {
    this.busy = this.busy.then(fn, fn);
    return this.busy;
  }

  /** Brings the server in line with the setting and the current Tailscale address. */
  private async sync(): Promise<void> {
    if (!this.enabled) {
      if (this.timer) clearInterval(this.timer);
      this.timer = null;
      this.problem = null;
      await this.server.stop();
      return;
    }
    this.timer ??= setInterval(() => void this.schedule(() => this.sync()), RECHECK_MS);
    const where = this.deps.hostOverride
      ? { host: this.deps.hostOverride, problem: null }
      : listenAddress(this.interfaces(), this.listen);
    const host = where.host;
    if (!host) {
      if (this.server.listening) await this.server.stop();
      this.problem = where.problem;
      this.deps.changed?.();
      return;
    }
    if (this.server.listening && this.server.host === host) return;
    await this.server.stop();
    try {
      await this.server.start(host, this.deps.port ?? REMOTE_PORT);
      this.problem = null;
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code;
      this.problem =
        code === 'EADDRINUSE'
          ? `Port ${this.deps.port ?? REMOTE_PORT} is already in use by another program.`
          : `Couldn't listen on ${host}: ${e instanceof Error ? e.message : String(e)}`;
      this.deps.log.warn('remote_listen_failed', { host, error: String(e) });
    }
    this.deps.changed?.();
  }
}

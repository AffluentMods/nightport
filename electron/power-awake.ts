// Keeps the computer awake while chats or background tasks are running, releasing immediately once
// everything is idle or Nightport quits. Pure wrapper around Electron's powerSaveBlocker so it can
// be unit-tested without Electron.

export interface PowerBlocker {
  start(type: 'prevent-app-suspension'): number;
  stop(id: number): void;
  isStarted(id: number): boolean;
}

export interface AwakeSettings {
  getSetting<T>(key: string, fallback: T): T;
  setSetting(key: string, value: unknown): void;
}

export interface KeepAwakeStatus {
  enabled: boolean;
  active: boolean;
}

export const KEEP_AWAKE_KEY = 'app.keepAwake';

export class KeepAwakeController {
  private blockerId: number | null = null;
  private activeCount = 0;

  constructor(
    private readonly settings: AwakeSettings,
    private readonly blocker: PowerBlocker,
  ) {}

  isEnabled(): boolean {
    return this.settings.getSetting<boolean>(KEEP_AWAKE_KEY, true) !== false;
  }

  status(): KeepAwakeStatus {
    return {
      enabled: this.isEnabled(),
      active: this.blockerId !== null && this.blocker.isStarted(this.blockerId),
    };
  }

  setEnabled(enabled: boolean): KeepAwakeStatus {
    this.settings.setSetting(KEEP_AWAKE_KEY, enabled);
    this.reconcile();
    return this.status();
  }

  sync(activeCount: number): KeepAwakeStatus {
    this.activeCount = Math.max(0, Math.floor(activeCount));
    this.reconcile();
    return this.status();
  }

  dispose(): void {
    this.activeCount = 0;
    this.stopBlocker();
  }

  private reconcile(): void {
    const want = this.isEnabled() && this.activeCount > 0;
    if (want && this.blockerId === null) {
      this.blockerId = this.blocker.start('prevent-app-suspension');
    } else if (!want && this.blockerId !== null) {
      this.stopBlocker();
    }
  }

  private stopBlocker(): void {
    if (this.blockerId === null) return;
    const id = this.blockerId;
    this.blockerId = null;
    try {
      if (this.blocker.isStarted(id)) this.blocker.stop(id);
    } catch {
      // Ignore already-stopped blocker IDs during teardown.
    }
  }
}

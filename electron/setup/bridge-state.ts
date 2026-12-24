// get_setup_state's facts, read straight from Nightport's database and this PC, so the stdio server
// (plain Node, no app running for it) and the app's own servers answer the same. Whether a
// connection has a key is whether its encrypted key file exists: the key is never opened here.
// No Electron imports.
import type { DatabaseSync } from 'node:sqlite';
import { existsSync } from 'node:fs';
import path from 'node:path';
import type { Edition } from '../shared/profiles';
import { Profiles } from '../store/profiles';
import { SetupService, defaultProbeOllama } from './service';
import { getVoice, voiceConnection } from '../voice/settings';
import type { SetupStateInput } from './bridge';

const CONNECTION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export interface StateSources {
  /** Nightport's data folder: the database's folder, with the keys folder in it. */
  dataDir: string;
  vaultRoot: string | null;
  edition?: Edition;
  /** The app's own detection, when it has one; otherwise Setup's is built here. */
  detectClients?: () => Promise<SetupStateInput['clients']>;
  probeOllama?: () => Promise<string[]>;
}

/** The setup as it is now, for setupStateText. */
export async function collectSetupState(db: DatabaseSync, src: StateSources): Promise<SetupStateInput> {
  const keys = path.join(src.dataDir, 'keys');
  const hasKey = (id: string) => CONNECTION_ID.test(id) && existsSync(path.join(keys, `conn-${id}.key`));
  const profiles = new Profiles(db, src.edition ?? 'private', hasKey);
  const getSetting = <T>(key: string, fallback: T): T => {
    const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined;
    if (!row) return fallback;
    try {
      return JSON.parse(row.value) as T;
    } catch {
      return fallback;
    }
  };
  const connections = profiles.listConnections();
  const projects = (
    db.prepare('SELECT name, path FROM projects WHERE archived_at IS NULL ORDER BY ord, name').all() as {
      name: string;
      path: string;
    }[]
  ).map((p) => ({ name: p.name, path: p.path }));
  const setup = new SetupService({
    getServerCommand: () => null,
    getSetting,
    setSetting: () => undefined,
    confirmConnect: async () => false,
    ...(src.probeOllama ? { probeOllama: src.probeOllama } : {}),
  });
  const [clients, ollamaModels] = await Promise.all([
    (src.detectClients ?? (() => setup.detectClients()))().catch(() => []),
    (src.probeOllama ?? defaultProbeOllama)().catch(() => [] as string[]),
  ]);
  const voice = getVoice({ getSetting, setSetting: () => undefined });
  return {
    connections,
    profiles: profiles.listProfiles(),
    crews: profiles.listCrews(),
    projects,
    clients,
    ollamaModels,
    vaultRoot: src.vaultRoot,
    voiceReady:
      voiceConnection(
        voice.connectionId,
        connections.filter((c) => c.hasKey),
      ) !== null,
  };
}

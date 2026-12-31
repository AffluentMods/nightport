// Stage-1 IPC schemas, desktop-only channel list, and handler wiring factory for ZestSSH.
// Ready to wire into electron/ipc/contract.ts, electron/ipc/handlers.ts, electron/preload.ts,
// electron/remote/wire.ts, and electron/shared/types.ts in the integration stage.
// No Electron imports.
import { z } from 'zod';
import type { ZestSshConnector } from './connector';
import {
  ZESTSSH_GRANT_LABEL_MAX,
  ZESTSSH_MAX_GRANT_HOSTS,
  ZESTSSH_MAX_GRANT_TTL_MS,
  ZESTSSH_MAX_PORT,
  ZESTSSH_MIN_PORT,
  type ZestSshChatGrantView,
  type ZestSshHostAliasResult,
  type ZestSshStatus,
} from './types';

const none = z.undefined();
const chatId = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const hostId = z
  .string()
  .min(1)
  .max(128)
  .refine((v) => v.trim() === v && !/[\u0000-\u001f\u007f-\u009f\s]|\p{Cf}/u.test(v), 'invalid host id');

/**
 * Exact Zod input schemas for every stage-1 ZestSSH IPC channel (matches electron/ipc/contract.ts).
 * Notice: no channel exposes raw tokens, opens sessions, reads terminals, or runs commands.
 */
export const ZESTSSH_IPC_SCHEMAS = {
  'zestssh:status': none,
  'zestssh:refresh': none,
  'zestssh:configure': z.strictObject({
    enabled: z.boolean().optional(),
    port: z.number().int().min(ZESTSSH_MIN_PORT).max(ZESTSSH_MAX_PORT).optional(),
    rootToken: z.string().min(1).max(300).nullable().optional(),
  }),
  'zestssh:disconnect': none,
  'zestssh:listHostAliases': z
    .strictObject({
      query: z.string().max(120).optional(),
      refresh: z.boolean().optional(),
    })
    .optional(),
  'zestssh:listChatGrants': none,
  'zestssh:getChatGrant': z.strictObject({ chatId }),
  'zestssh:setChatGrant': z.strictObject({
    chatId,
    label: z.string().trim().min(1).max(ZESTSSH_GRANT_LABEL_MAX),
    hostIds: z.array(hostId).max(ZESTSSH_MAX_GRANT_HOSTS),
    expiresInMs: z.number().int().positive().max(ZESTSSH_MAX_GRANT_TTL_MS).nullable().optional(),
  }),
  'zestssh:revokeChatGrant': z.strictObject({ chatId }),
} as const;

export type ZestSshIpcChannel = keyof typeof ZESTSSH_IPC_SCHEMAS;

/**
 * All ZestSSH channels MUST be added to DESKTOP_ONLY in electron/remote/wire.ts so paired phones
 * can never configure tokens, inspect host aliases, or alter per-chat grants.
 */
export const ZESTSSH_DESKTOP_ONLY_CHANNELS: readonly ZestSshIpcChannel[] = Object.keys(
  ZESTSSH_IPC_SCHEMAS,
) as ZestSshIpcChannel[];

export interface ZestSshIpcHandlers {
  'zestssh:status': () => ZestSshStatus;
  'zestssh:refresh': () => Promise<ZestSshStatus>;
  'zestssh:configure': (input: z.infer<(typeof ZESTSSH_IPC_SCHEMAS)['zestssh:configure']>) => Promise<ZestSshStatus>;
  'zestssh:disconnect': () => Promise<ZestSshStatus>;
  'zestssh:listHostAliases': (
    input: z.infer<(typeof ZESTSSH_IPC_SCHEMAS)['zestssh:listHostAliases']>,
  ) => Promise<ZestSshHostAliasResult>;
  'zestssh:listChatGrants': () => ZestSshChatGrantView[];
  'zestssh:getChatGrant': (
    input: z.infer<(typeof ZESTSSH_IPC_SCHEMAS)['zestssh:getChatGrant']>,
  ) => ZestSshChatGrantView | null;
  'zestssh:setChatGrant': (
    input: z.infer<(typeof ZESTSSH_IPC_SCHEMAS)['zestssh:setChatGrant']>,
  ) => Promise<ZestSshChatGrantView>;
  'zestssh:revokeChatGrant': (input: z.infer<(typeof ZESTSSH_IPC_SCHEMAS)['zestssh:revokeChatGrant']>) => Promise<void>;
}

/** Creates main-process IPC handler functions bound to a ZestSshConnector instance. */
export function createZestSshIpcHandlers(connector: ZestSshConnector): ZestSshIpcHandlers {
  return {
    'zestssh:status': () => connector.status(),
    'zestssh:refresh': () => connector.refreshStatus(),
    'zestssh:configure': (input) => connector.configure(input),
    'zestssh:disconnect': () => connector.disconnectAndForget(),
    'zestssh:listHostAliases': (input) => connector.listHostAliases(input),
    'zestssh:listChatGrants': () => connector.listChatGrants(),
    'zestssh:getChatGrant': ({ chatId: id }) => connector.getChatGrant(id),
    'zestssh:setChatGrant': (input) => connector.setChatGrant(input),
    'zestssh:revokeChatGrant': ({ chatId: id }) => connector.revokeChatGrant(id),
  };
}

// Main-process desktop connector for installed ZestSSH desktop (stage 1: discovery,
// status, host aliases only, and per-chat default-deny grants).
export { ZestSshConnector, type ZestSshConnectorDeps } from './connector';
export {
  buildChatGrantRecord,
  evaluateChatGrant,
  isValidChatId,
  isValidHostId,
  isValidPort,
  loadPersistedState,
  parseGrantRecord,
  sanitizeLabel,
  savePersistedState,
  toGrantView,
  ZESTSSH_STATE_VERSION,
  type PersistedZestSshState,
} from './grants';
export {
  createZestSshIpcHandlers,
  ZESTSSH_DESKTOP_ONLY_CHANNELS,
  ZESTSSH_IPC_SCHEMAS,
  type ZestSshIpcChannel,
  type ZestSshIpcHandlers,
} from './ipc';
export {
  CipherZestSshSecretStore,
  validateZestSshToken,
  ZESTSSH_STATE_KEY,
  type ZestSshSecretStore,
  type ZestSshStateStore,
} from './storage';
export {
  assertLoopbackMcpUrl,
  buildCapabilities,
  computeZestSshProof,
  filterHostAliases,
  parseHostAliases,
  verifyServerProof,
  ZestSshProtocolClient,
  zestSshTokenHash,
  type DiscoveryResult,
  type ProbeResult,
  type ProbeSuccess,
  type ProofResult,
  type ProtocolFailure,
  type ZestSshHttpRequest,
  type ZestSshHttpResponse,
  type ZestSshHttpTransport,
} from './transport';
export * from './types';

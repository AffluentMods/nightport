// Re-exports the shared Game Studio IPC contract from electron/shared/game-studio.ts
// and defines the injectable renderer client interface for mocked unit tests.
export {
  STUDIO_CHANGE_KINDS,
  STUDIO_DOC_IDS,
  STUDIO_MODES,
  STUDIO_MODE_INFO,
  STUDIO_RELEASES,
  STUDIO_ROLES,
  STUDIO_ROLE_IDS,
  STUDIO_VERSION,
  studioRole,
  type StudioApplied,
  type StudioApply,
  type StudioChange,
  type StudioChangeKind,
  type StudioChat,
  type StudioChoices,
  type StudioDocId,
  type StudioMember,
  type StudioMode,
  type StudioOutcome,
  type StudioPackInfo,
  type StudioPreview,
  type StudioRole,
  type StudioRoleId,
  type StudioRollback,
  type StudioRun,
  type StudioSeat,
  type StudioState,
  type StudioStatus,
} from '../../electron/shared/game-studio';
export {
  WORKSPACES,
  WORKSPACE_IDS,
  usesGame,
  workspaceRoles,
  type Workspace,
  type WorkspaceId,
} from '../../electron/shared/workspace';

import type {
  StudioApplied,
  StudioApply,
  StudioChoices,
  StudioPreview,
  StudioRollback,
  StudioRun,
  StudioStatus,
} from '../../electron/shared/game-studio';

export interface GameStudioClient {
  isAvailable(): boolean;
  statuses(): Promise<StudioStatus[]>;
  status(projectId: number): Promise<StudioStatus>;
  preview(input: StudioChoices & { projectId: number }): Promise<StudioPreview>;
  apply(input: StudioApply): Promise<StudioApplied>;
  history(projectId: number): Promise<StudioRun[]>;
  rollback(input: { projectId: number; runId: string; dry: boolean }): Promise<StudioRollback>;
  later(projectId: number): Promise<StudioStatus>;
  onChanged(listener: (projectId: number) => void): () => void;
}

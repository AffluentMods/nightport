// Runtime IPC adapter binding directly to window.switchboard.gameStudio (owned by backend branch).
// Fails honestly when the backend IPC namespace is not yet registered; never fakes success.
import type { Result } from '../../electron/shared/types';
import type {
  GameStudioClient,
  StudioApplied,
  StudioApply,
  StudioChoices,
  StudioPreview,
  StudioRollback,
  StudioRun,
  StudioStatus,
} from './types';

interface RawGameStudioBridge {
  statuses(): Promise<Result<StudioStatus[]>>;
  status(input: { projectId: number }): Promise<Result<StudioStatus>>;
  preview(input: StudioChoices & { projectId: number }): Promise<Result<StudioPreview>>;
  apply(input: StudioApply): Promise<Result<StudioApplied>>;
  history(input: { projectId: number }): Promise<Result<StudioRun[]>>;
  rollback(input: { projectId: number; runId: string; dry: boolean }): Promise<Result<StudioRollback>>;
  later(input: { projectId: number }): Promise<Result<StudioStatus>>;
  onChanged(listener: (projectId: number) => void): () => void;
}

async function unwrapResult<T>(promise: Promise<Result<T>>): Promise<T> {
  const res = await promise;
  if (!res.ok) throw new Error(res.error);
  return res.data;
}

function getBridge(): RawGameStudioBridge | null {
  const win = (globalThis as { window?: { switchboard?: { gameStudio?: RawGameStudioBridge } } }).window;
  const maybe = win?.switchboard?.gameStudio;
  if (!maybe || typeof maybe.preview !== 'function' || typeof maybe.apply !== 'function') return null;
  return maybe;
}

const NOT_READY = 'Game Studio backend is not connected in this build yet. No changes were made.';

export const defaultGameStudioClient: GameStudioClient = {
  isAvailable: () => getBridge() !== null,

  async statuses(): Promise<StudioStatus[]> {
    const b = getBridge();
    if (!b) return [];
    return unwrapResult(b.statuses());
  },

  async status(projectId: number): Promise<StudioStatus> {
    const b = getBridge();
    if (!b) throw new Error(NOT_READY);
    return unwrapResult(b.status({ projectId }));
  },

  async preview(input: StudioChoices & { projectId: number }): Promise<StudioPreview> {
    const b = getBridge();
    if (!b) throw new Error(NOT_READY);
    return unwrapResult(b.preview(input));
  },

  async apply(input: StudioApply): Promise<StudioApplied> {
    const b = getBridge();
    if (!b) throw new Error(NOT_READY);
    return unwrapResult(b.apply(input));
  },

  async history(projectId: number): Promise<StudioRun[]> {
    const b = getBridge();
    if (!b) return [];
    return unwrapResult(b.history({ projectId }));
  },

  async rollback(input: { projectId: number; runId: string; dry: boolean }): Promise<StudioRollback> {
    const b = getBridge();
    if (!b) throw new Error(NOT_READY);
    return unwrapResult(b.rollback(input));
  },

  async later(projectId: number): Promise<StudioStatus> {
    const b = getBridge();
    if (!b) throw new Error(NOT_READY);
    return unwrapResult(b.later({ projectId }));
  },

  onChanged(listener: (projectId: number) => void): () => void {
    const b = getBridge();
    if (!b || typeof b.onChanged !== 'function') return () => undefined;
    return b.onChanged(listener);
  },
};

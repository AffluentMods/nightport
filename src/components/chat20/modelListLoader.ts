import type { ModelOption, ProviderId } from '../../../electron/shared/types';

/**
 * Whether this AI has a selectable model list to load from `providers:models`.
 * Saved API profiles (`api`) pin their own model inside the profile, so `ApiProvider.models()`
 * returns an empty list by design.
 */
export function providerHasModelList(provider: ProviderId): boolean {
  return provider !== 'api';
}

export interface ModelListState {
  models: ModelOption[];
  loading: boolean;
  failed: boolean;
}

export const INITIAL_MODEL_LIST_STATE: ModelListState = {
  models: [],
  loading: false,
  failed: false,
};

export interface ModelListController {
  /** Load (or reload) models for the active chat and AI. Stale responses from earlier calls are ignored. */
  load(targetKey: string, provider: ProviderId): Promise<void>;
  /** Cancel interest in any in-flight request. */
  dispose(): void;
}

/**
 * Guards `providers:models` requests against out-of-order responses when the user switches chats or
 * switches the active AI while an earlier fetch is still in flight.
 */
export function createModelListController(
  fetchModels: (provider: ProviderId) => Promise<ModelOption[]>,
  onChange: (state: ModelListState) => void,
): ModelListController {
  let seq = 0;
  let activeKey: string | null = null;
  let activeProvider: ProviderId | null = null;
  let lastModels: ModelOption[] = [];
  let disposed = false;

  const emit = (state: ModelListState) => {
    if (disposed) return;
    lastModels = state.models;
    onChange(state);
  };

  return {
    load(targetKey: string, provider: ProviderId): Promise<void> {
      const id = ++seq;
      const sameTarget = activeKey === targetKey && activeProvider === provider;
      activeKey = targetKey;
      activeProvider = provider;

      if (!providerHasModelList(provider)) {
        emit({ models: [], loading: false, failed: false });
        return Promise.resolve();
      }

      // Switching chats or AIs clears the old list immediately so the previous AI's models never show.
      emit({ models: sameTarget ? lastModels : [], loading: true, failed: false });

      return fetchModels(provider).then(
        (list) => {
          if (disposed || id !== seq || activeKey !== targetKey || activeProvider !== provider) return;
          emit({
            models: list,
            loading: false,
            failed: list.length === 0,
          });
        },
        () => {
          if (disposed || id !== seq || activeKey !== targetKey || activeProvider !== provider) return;
          emit({
            models: [],
            loading: false,
            failed: true,
          });
        },
      );
    },
    dispose() {
      disposed = true;
      seq++;
      activeKey = null;
      activeProvider = null;
    },
  };
}

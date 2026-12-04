import type { NightportApi } from '../electron/shared/types';

declare global {
  interface Window {
    switchboard: NightportApi;
  }
}

export {};

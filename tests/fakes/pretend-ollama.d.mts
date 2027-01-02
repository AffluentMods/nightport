export function pretendProgram(name: string, o?: { signer?: string; filler?: number }): Buffer;
export interface PretendOllama {
  faults: {
    cutAfter?: number;
    pullError?: string;
    always?: boolean;
    cutPull?: boolean;
    slow?: number;
    noTag?: boolean;
    redirectTo?: string;
    checksum?: string;
    notOllama?: boolean;
  };
  seen: { ranges: number[]; served: number; pulls: number; deleted: string[]; starts: number };
  models: Set<string>;
  name: string;
  releases: string;
  host: string;
  base: string;
  size(): number;
  release(next: string, bytes?: Buffer): void;
  readonly running: boolean;
  start(): void;
  stop(): void;
  close(): Promise<void>;
}
export function pretendOllama(o?: {
  name?: string;
  program?: Buffer;
  version?: string;
  layers?: number[];
  step?: number;
}): Promise<PretendOllama>;

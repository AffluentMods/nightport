export interface MockAi {
  url: string;
  /** Each request that asked for an answer of the AI itself. */
  asked: unknown[];
  close(): Promise<void>;
}
/** Asks for the steps in `script`, one a turn, and then says "done". */
export function mockAi(script: object[]): Promise<MockAi>;
/** This process's environment without anything that belongs to a real account. */
export function cleanEnv(more?: Record<string, string>): Record<string, string>;

import fs from 'node:fs';
import path from 'node:path';
import { type SmallFiles, writtenHere } from './small-files';
import { redactText } from './store/redact';

export interface Logger {
  readonly file: string;
  info(event: string, data?: Record<string, unknown>): void;
  warn(event: string, data?: Record<string, unknown>): void;
  error(event: string, data?: Record<string, unknown>): void;
}

/** JSON-lines log, redacted, rotated at `maxBytes` keeping `keep` old files. Never throws. */
export function createLogger(
  dir: string,
  { maxBytes = 5 * 1024 * 1024, keep = 3, files = writtenHere as SmallFiles } = {},
): Logger {
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'main.log');

  const aside = Array.from({ length: keep }, (_, i) => path.join(dir, `main.${i + 1}.log`));

  const write = (level: string, event: string, data?: Record<string, unknown>) => {
    try {
      const line = JSON.stringify({ t: new Date().toISOString(), level, event, ...data });
      files.append(file, `${redactText(line).value}\n`, maxBytes, aside);
    } catch {
      // Logging must never take the app down.
    }
  };

  return {
    file,
    info: (event, data) => write('info', event, data),
    warn: (event, data) => write('warn', event, data),
    error: (event, data) => write('error', event, data),
  };
}

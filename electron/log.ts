import fs from 'node:fs';
import path from 'node:path';
import { redactText } from './store/redact';

export interface Logger {
  readonly file: string;
  info(event: string, data?: Record<string, unknown>): void;
  warn(event: string, data?: Record<string, unknown>): void;
  error(event: string, data?: Record<string, unknown>): void;
}

/** JSON-lines log, redacted, rotated at `maxBytes` keeping `keep` old files. Never throws. */
export function createLogger(dir: string, { maxBytes = 5 * 1024 * 1024, keep = 3 } = {}): Logger {
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'main.log');

  const rotate = () => {
    let size = 0;
    try {
      size = fs.statSync(file).size;
    } catch {
      return;
    }
    if (size < maxBytes) return;
    for (let i = keep - 1; i >= 1; i--) {
      const from = path.join(dir, `main.${i}.log`);
      if (fs.existsSync(from)) fs.renameSync(from, path.join(dir, `main.${i + 1}.log`));
    }
    fs.renameSync(file, path.join(dir, 'main.1.log'));
  };

  const write = (level: string, event: string, data?: Record<string, unknown>) => {
    try {
      rotate();
      const line = JSON.stringify({ t: new Date().toISOString(), level, event, ...data });
      fs.appendFileSync(file, `${redactText(line).value}\n`);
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

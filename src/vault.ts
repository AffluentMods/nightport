import { useEffect, useState } from 'react';
import type { NoteKind, VaultInfo } from '../electron/shared/types';
import { api, unwrap } from './api';

let cached: Promise<VaultInfo> | null = null;

/** The vault's status (Obsidian installed, skills, desktop app entry). Fetched once, refreshable. */
export function vaultInfo(refresh = false): Promise<VaultInfo> {
  if (!cached || refresh) {
    cached = unwrap(api.vault.info());
    cached.catch(() => {
      cached = null;
    });
  }
  return cached;
}

export function useVaultInfo(refreshKey = 0): VaultInfo | null {
  const [info, setInfo] = useState<VaultInfo | null>(null);
  useEffect(() => {
    let live = true;
    vaultInfo(refreshKey > 0)
      .then((v) => live && setInfo(v))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [refreshKey]);
  return info;
}

export const KIND_LABELS: Record<NoteKind, string> = {
  'chat-note': 'Chat notes',
  artifact: 'Made in a chat',
  attachment: 'Attached file',
  library: 'Library',
  research: 'Research',
  memory: 'Memory',
  'claude-ai': 'claude.ai chat',
  skill: 'Skill',
  handoff: 'Handoff you sent',
  note: 'Note',
};

/**
 * Obsidian links shown as plain text in the app's own Markdown view (it has no idea where a
 * [[link]] leads): `[[path|name]]` reads as "name", an embed as "(embedded: name)".
 */
export function readableMarkdown(body: string): string {
  return body
    .replace(/!\[\[([^\]|]+)(?:\|[^\]]*)?\]\]/g, (_m, target: string) => `*(embedded: ${target.split('/').pop()})*`)
    .replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, (_m, _t, alias: string) => alias)
    .replace(/\[\[([^\]]+)\]\]/g, (_m, target: string) => target.split('/').pop() ?? target)
    .replace(/^> \[!(\w+)\][ \t]*(.*)$/gm, (_m, _kind, title: string) => `> **${title || 'Note'}**`);
}

/** The notices Nightport writes at the top of notes; the app says the same in its own banner. */
const OWN_NOTICE = /^> \[!(note|warning)\] (Written by Nightport|From the web|Imported from claude\.ai)\s*$/;

/** A note's body for the app's view: without Nightport's own notice, or a first heading that repeats the title. */
export function bodyForView(body: string, title: string): string {
  let lines = body.split('\n');
  const skipBlank = () => {
    while (lines.length && !lines[0]!.trim()) lines = lines.slice(1);
  };
  skipBlank();
  if (OWN_NOTICE.test(lines[0] ?? '')) {
    let i = 0;
    while (i < lines.length && lines[i]!.startsWith('>')) i++;
    lines = lines.slice(i);
    skipBlank();
  }
  if (/^#\s/.test(lines[0] ?? '') && lines[0]!.replace(/^#\s+/, '').trim() === title.trim()) lines = lines.slice(1);
  return readableMarkdown(lines.join('\n'));
}

/** An ISO time in words, the way the rest of the app shows times. */
export const isoForFormat = (iso: string) => iso.replace('T', ' ').slice(0, 19);

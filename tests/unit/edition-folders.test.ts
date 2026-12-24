import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EDITION_MARKER, chooseDataFolder, folderEdition, markEdition } from '../../electron/edition-folders';

const editionFolderName = (edition: 'public' | 'private', appData: string, base: string, marker: string) =>
  chooseDataFolder(edition, appData, base, marker, () => ({ moved: false, backup: null, problem: 'not here' })).name;

// Which folder each edition uses (the move itself is in edition-move.test.ts).
describe('edition folders', () => {
  let appData: string;
  beforeEach(() => {
    appData = mkdtempSync(path.join(os.tmpdir(), 'np-editions-'));
  });
  afterEach(() => rmSync(appData, { recursive: true, force: true }));
  const plain = () => path.join(appData, 'Nightport');

  it('a fresh machine: both editions use the plain name', () => {
    expect(editionFolderName('public', appData, 'Nightport', 'switchboard.db')).toBe('Nightport');
    expect(editionFolderName('private', appData, 'Nightport', 'switchboard.db')).toBe('Nightport');
  });

  it("the public edition opens the private edition's data only by moving it, marked or not", () => {
    mkdirSync(plain());
    writeFileSync(path.join(plain(), 'switchboard.db'), '');
    // From before markers: data and no marker is the private edition's (the public one never shipped).
    expect(folderEdition(plain(), 'switchboard.db')).toBe('private');
    expect(editionFolderName('public', appData, 'Nightport', 'switchboard.db')).toBe('Nightport');
    markEdition(plain(), 'private');
    expect(editionFolderName('public', appData, 'Nightport', 'switchboard.db')).toBe('Nightport');
    expect(editionFolderName('private', appData, 'Nightport', 'switchboard.db')).toBe('Nightport');
    expect(editionFolderName('public', appData, 'Nightport-dev', 'switchboard.db')).toBe('Nightport-dev');
  });

  it("the public edition keeps its own plain folder; Electron's own files alone don't make it private's", () => {
    mkdirSync(plain());
    writeFileSync(path.join(plain(), 'Preferences'), '{}');
    expect(editionFolderName('public', appData, 'Nightport', 'switchboard.db')).toBe('Nightport');
    markEdition(plain(), 'public');
    writeFileSync(path.join(plain(), 'switchboard.db'), '');
    expect(editionFolderName('public', appData, 'Nightport', 'switchboard.db')).toBe('Nightport');
  });

  it('marks once and never changes a mark', () => {
    mkdirSync(plain());
    markEdition(plain(), 'private');
    markEdition(plain(), 'public');
    expect(JSON.parse(readFileSync(path.join(plain(), EDITION_MARKER), 'utf8'))).toEqual({ edition: 'private' });
  });
});

describe('the edition marker is written whole', () => {
  it('marking and the seen notice leave a whole marker and no temp file behind', async () => {
    const { existsSync, readdirSync } = await import('node:fs');
    const { markMoveNoticeSeen, moveNotice } = await import('../../electron/edition-folders');
    const dir = mkdtempSync(path.join(os.tmpdir(), 'np-marker-'));
    try {
      markEdition(dir, 'public');
      expect(JSON.parse(readFileSync(path.join(dir, EDITION_MARKER), 'utf8'))).toEqual({ edition: 'public' });
      writeFileSync(
        path.join(dir, EDITION_MARKER),
        JSON.stringify({ edition: 'public', from: 'private', movedAt: 'x', backup: '/b' }),
      );
      expect(moveNotice(dir)).toEqual({ backup: '/b' });
      markMoveNoticeSeen(dir);
      expect(moveNotice(dir)).toBeNull();
      expect(JSON.parse(readFileSync(path.join(dir, EDITION_MARKER), 'utf8')).noticeSeen).toBe(true);
      expect(readdirSync(dir).filter((f) => f.endsWith('.tmp'))).toEqual([]);
      expect(existsSync(path.join(dir, `${EDITION_MARKER}.tmp`))).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

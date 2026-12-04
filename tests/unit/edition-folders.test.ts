import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EDITION_MARKER, editionFolderName, folderEdition, markEdition } from '../../electron/edition-folders';

// The public and private editions never share a data folder.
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

  it("the public edition never opens the private edition's data, marked or not", () => {
    mkdirSync(plain());
    writeFileSync(path.join(plain(), 'switchboard.db'), '');
    // From before markers: data and no marker is the private edition's (the public one never shipped).
    expect(folderEdition(plain(), 'switchboard.db')).toBe('private');
    expect(editionFolderName('public', appData, 'Nightport', 'switchboard.db')).toBe('Nightport Public');
    markEdition(plain(), 'private');
    expect(editionFolderName('public', appData, 'Nightport', 'switchboard.db')).toBe('Nightport Public');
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

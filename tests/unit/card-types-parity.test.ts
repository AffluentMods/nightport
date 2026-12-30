import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import type { DatabaseSync } from 'node:sqlite';
import os from 'node:os';
import path from 'node:path';
import { CardIndex, type CardRoot } from '../../electron/cards/index';
import { CARD_TYPES as MODEL_CARD_TYPES } from '../../electron/cards/model';
import { cardById, listCards } from '../../electron/cards/queries';
import { createCardFile, saveCardFile } from '../../electron/cards/write';
import { contract } from '../../electron/ipc/contract';
import type { Logger } from '../../electron/log';
import {
  BRAIN_CARD_CREATABLE_TYPES,
  BRAIN_CARD_SYSTEM_TYPES,
  BRAIN_CARD_TYPES,
  type MustAsk,
  type PermissionRequest,
} from '../../electron/shared/types';
import { openDatabase } from '../../electron/store/db';
import { Store } from '../../electron/store/repo';
import {
  CARD_CREATABLE_TYPES,
  CARD_SYSTEM_TYPES,
  CARD_TYPES as UI_CARD_TYPES,
  CARD_TYPE_LABEL,
  CARD_TYPE_TOOLTIP,
  isCreatableCardType,
  isSystemCardType,
  type CardsApi,
} from '../../src/brain/cardsApi';

const NOW = new Date(2026, 11, 28);
const log = {
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  debug: () => undefined,
} as unknown as Logger;

describe('Brain card type parity across model, shared types, IPC contract and desktop UI', () => {
  it('keeps model CARD_TYPES, shared BRAIN_CARD_TYPES and renderer CARD_TYPES identical with a clean creatable/system partition', () => {
    expect([...BRAIN_CARD_TYPES]).toEqual([...MODEL_CARD_TYPES]);
    expect([...UI_CARD_TYPES]).toEqual([...MODEL_CARD_TYPES]);
    expect([...CARD_CREATABLE_TYPES]).toEqual([...BRAIN_CARD_CREATABLE_TYPES]);
    expect([...CARD_SYSTEM_TYPES]).toEqual([...BRAIN_CARD_SYSTEM_TYPES]);

    // System-generated structural kinds and user-creatable kinds form an exact disjoint partition.
    const creatableSet = new Set<string>(BRAIN_CARD_CREATABLE_TYPES);
    const systemSet = new Set<string>(BRAIN_CARD_SYSTEM_TYPES);
    expect([...systemSet].sort()).toEqual(['manifest', 'moc']);
    for (const s of systemSet) expect(creatableSet.has(s)).toBe(false);
    expect([...creatableSet, ...systemSet].sort()).toEqual([...BRAIN_CARD_TYPES].sort());

    for (const t of UI_CARD_TYPES) {
      expect(CARD_TYPE_LABEL[t].trim().length, `missing label for ${t}`).toBeGreaterThan(0);
      expect(isSystemCardType(t)).toBe(systemSet.has(t));
      expect(isCreatableCardType(t)).toBe(creatableSet.has(t));
      expect(isSystemCardType(t) !== isCreatableCardType(t)).toBe(true);
    }

    // Legacy 7 plain-word labels stay unchanged for older vaults and ordinary notes.
    expect(CARD_TYPE_LABEL).toMatchObject({
      'rule-card': 'Rule card',
      sop: 'Procedure',
      adr: 'Decision',
      project: 'Project',
      asset: 'Asset',
      source: 'Source',
      note: 'Note',
    });
    expect(CARD_TYPE_TOOLTIP.moc).toBeTruthy();
    expect(CARD_TYPE_TOOLTIP.manifest).toBeTruthy();
    expect(CARD_TYPE_TOOLTIP['pattern-card']).toBeTruthy();
    expect(CARD_TYPE_TOOLTIP['gotcha-card']).toBeTruthy();

    // Accepted task 47 shared MustAsk type remains intact alongside card types.
    const reasons: MustAsk[] = ['memory', 'provider'];
    const req: PermissionRequest = {
      requestId: 'r1',
      toolUseId: 't1',
      tool: 'Edit',
      input: {},
      canRemember: false,
      mustAsk: reasons[0],
    };
    expect(req.mustAsk).toBe('memory');
  });

  it('validates cards:list, cards:save and cards:create accurately in IPC contract', () => {
    const baseProps = {
      domain: 'engineering',
      status: 'active' as const,
      lastVerified: '2026-12-28',
      reviewCycleDays: 90,
    };

    // cards:list and cards:save accept every indexed card type (including manifest and moc).
    for (const type of BRAIN_CARD_TYPES) {
      expect(contract['cards:list'].safeParse({ scope: 'demo', type }).success, `list ${type}`).toBe(true);
      expect(
        contract['cards:save'].safeParse({ id: 'card-1', props: { ...baseProps, type } }).success,
        `save ${type}`,
      ).toBe(true);
    }
    expect(contract['cards:list'].safeParse({ type: 'malware' }).success).toBe(false);
    expect(contract['cards:save'].safeParse({ id: 'card-1', props: { ...baseProps, type: 'malware' } }).success).toBe(
      false,
    );

    // cards:create accepts user-creatable types and rejects system-generated structural kinds.
    for (const type of BRAIN_CARD_CREATABLE_TYPES) {
      expect(
        contract['cards:create'].safeParse({
          scope: 'demo',
          folder: 'docs',
          title: `New ${type}`,
          props: { ...baseProps, type },
          body: 'Body text.',
        }).success,
        `create ${type}`,
      ).toBe(true);
    }
    for (const type of BRAIN_CARD_SYSTEM_TYPES) {
      expect(
        contract['cards:create'].safeParse({
          scope: 'demo',
          folder: 'docs',
          title: `Blocked ${type}`,
          props: { ...baseProps, type },
          body: 'Body text.',
        }).success,
        `create should reject system type ${type}`,
      ).toBe(false);
    }
    expect(
      contract['cards:create'].safeParse({
        scope: 'demo',
        folder: 'docs',
        title: 'Bad',
        props: { ...baseProps, type: 'malware' },
        body: 'Body',
      }).success,
    ).toBe(false);
  });

  it('renders only user-creatable types in DistillDialog create mode and preserves note as default', async () => {
    vi.stubGlobal('window', { switchboard: {} });
    vi.stubGlobal('CSS', { supports: () => false });
    try {
      const { DistillDialog } = await import('../../src/brain/DistillDialog');
      const mockApi: CardsApi = {
        list: async () => ({ ok: true, data: { cards: [], total: 0, scopes: [], domains: [] } }),
        get: async () => ({ ok: false, error: 'unused' }),
        save: async () => ({ ok: false, error: 'unused' }),
        create: async () => ({ ok: false, error: 'unused' }),
        cover: async () => ({ ok: true, data: null }),
        openExternal: async () => ({ ok: true, data: undefined }),
        folders: async () => ({ ok: true, data: ['docs'] }),
        distill: async () => ({ ok: false, error: 'unused' }),
      };

      const html = renderToStaticMarkup(
        createElement(DistillDialog, {
          mode: 'create',
          scopes: [{ scope: 'playbooks', name: 'Playbooks', count: 0 }],
          api: mockApi,
          onCreated: () => undefined,
          onClose: () => undefined,
        }),
      );

      // Extract the exact <select ... data-testid="distill-type">...</select> block.
      const selectMatch = /<select[^>]*data-testid="distill-type"[^>]*>([\s\S]*?)<\/select>/.exec(html);
      expect(selectMatch).not.toBeNull();
      const selectHtml = selectMatch![1]!;
      const optionValues = [...selectHtml.matchAll(/<option[^>]*value="([^"]+)"/g)].map((m) => m[1]);
      expect(optionValues).toEqual([...CARD_CREATABLE_TYPES]);
      // Every creatable label is present; default selection remains ordinary 'note'.
      for (const t of CARD_CREATABLE_TYPES) {
        expect(selectHtml).toContain(`>${CARD_TYPE_LABEL[t]}<`);
      }
      expect(selectHtml).toMatch(/<option[^>]*value="note"[^>]*selected=""/);
      // System-generated structural kinds must not be offered in New note.
      for (const s of CARD_SYSTEM_TYPES) {
        expect(optionValues).not.toContain(s);
      }
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('Brain card filters and file persistence across legacy and upgraded vaults', () => {
  let tmp: string;
  let db: DatabaseSync;
  let index: CardIndex;
  let roots: CardRoot[];

  beforeEach(() => {
    tmp = mkdtempSync(path.join(os.tmpdir(), 'np-card-parity-'));
    db = openDatabase(':memory:');
    const store = new Store(db);
    const dir = path.join(tmp, 'vault-proj');
    mkdirSync(dir, { recursive: true });
    const p = store.addProject(dir, 'Vault Proj');
    roots = [{ scope: 'vault-proj', name: 'Vault Proj', projectId: p.id, dir }];
    index = new CardIndex({ db, log, roots: () => roots, denied: () => false });
  });

  afterEach(() => {
    index.close();
    db.close();
    rmSync(tmp, { recursive: true, force: true });
  });

  it('filters all 13 card types, preserves plain notes and older vaults, and saves existing system cards safely', () => {
    const dir = roots[0]!.dir;
    const put = (rel: string, text: string) => {
      const abs = path.join(dir, ...rel.split('/'));
      mkdirSync(path.dirname(abs), { recursive: true });
      writeFileSync(abs, text, 'utf8');
    };

    // Plain ordinary note without frontmatter (older vault compatibility).
    put('notes/plain.md', '# Plain ordinary note\n\nJust markdown text.\n');

    // One card for every other supported type (all 12 remaining types).
    for (const type of BRAIN_CARD_TYPES) {
      if (type === 'note') continue;
      put(
        `typed/${type}.md`,
        `---\nid: id-${type}\ntype: ${type}\ndomain: core\nstatus: active\nlast_verified: 2026-12-20\nreview_cycle_days: 90\n---\n# Card ${type}\n\nDetails for ${type}.\n`,
      );
    }

    const scan = index.scan();
    expect(scan.total).toBe(BRAIN_CARD_TYPES.length);

    // Filtering by each of the 13 types returns the exact matching card.
    for (const type of BRAIN_CARD_TYPES) {
      const listed = listCards(db, { scope: 'vault-proj', type }, NOW);
      expect(listed.total, `filter ${type}`).toBe(1);
      expect(listed.cards[0]!.type).toBe(type);
    }
    expect(cardById(db, 'vault-proj/notes/plain', NOW)!.card).toMatchObject({
      title: 'Plain ordinary note',
      type: 'note',
      status: '',
    });

    const deps = { roots: () => roots, denied: () => false };

    // Saving an existing manifest card (system kind) passes IPC contract and preserves its type on disk.
    const saveInput = contract['cards:save'].parse({
      id: 'id-manifest',
      props: {
        type: 'manifest',
        domain: 'system',
        status: 'active',
        lastVerified: '2026-12-28',
        reviewCycleDays: 90,
      },
    });
    saveCardFile(deps, { scope: 'vault-proj', path: 'typed/manifest.md' }, saveInput.props);
    expect(readFileSync(path.join(dir, 'typed', 'manifest.md'), 'utf8')).toContain('type: manifest');

    // Creating a new user-creatable pattern-card passes IPC contract and indexes cleanly.
    const createInput = contract['cards:create'].parse({
      scope: 'vault-proj',
      folder: 'patterns',
      title: 'Single entry bootstrap',
      props: {
        type: 'pattern-card',
        domain: 'architecture',
        status: 'draft',
        lastVerified: '2026-12-28',
        reviewCycleDays: 180,
      },
      body: 'Boot modules in deterministic order.',
    });
    const rel = createCardFile(deps, createInput);
    expect(rel).toBe('patterns/single-entry-bootstrap.md');
    index.scan();
    expect(listCards(db, { scope: 'vault-proj', type: 'pattern-card' }, NOW).total).toBe(2);
  });
});

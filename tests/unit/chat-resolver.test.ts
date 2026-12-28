import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  HOTLINK_LABEL_MAX,
  buildChatCandidates,
  formatChatHotlink,
  parseChatHotlinkHref,
  resolveChatCandidates,
  splitHotlinkText,
  type ChatCandidate,
} from '../../electron/shared/chat-resolver';
import type { Chat, Project, ProjectFolder } from '../../electron/shared/types';

const makeCandidate = (overrides: Partial<ChatCandidate> & { chatId: number; title: string }): ChatCandidate => ({
  projectId: 1,
  provider: 'claude',
  model: 'claude-sonnet-4-5',
  profileId: null,
  listFolderId: null,
  folderLabel: 'harbor-app',
  projectName: 'harbor-app',
  ...overrides,
});

describe('chat-resolver and hotlink parser', () => {
  it('uses sidebar folder as Tier 1 when filed and falls back to project when unfiled', () => {
    const visible: ChatCandidate[] = [
      makeCandidate({ chatId: 1, title: 'Active', projectId: 1, listFolderId: 10, folderLabel: 'Core' }),
      makeCandidate({ chatId: 2, title: 'Design', projectId: 1, listFolderId: 10, folderLabel: 'Core' }),
      makeCandidate({
        chatId: 3,
        title: 'Design',
        projectId: 2,
        listFolderId: 20,
        folderLabel: 'Web',
        projectName: 'lantern-app',
      }),
      makeCandidate({ chatId: 4, title: 'Docs', projectId: 1, listFolderId: null, folderLabel: 'harbor-app' }),
    ];

    // Active chat filed in folder 10 ("Core"): only chat 2 is Tier 1; chats 3 and 4 are Tier 2.
    const filed = resolveChatCandidates(
      '',
      {
        activeChatId: 1,
        currentFolderId: 10,
        currentFolderName: 'Core',
        currentProjectId: 1,
        currentProjectName: 'harbor-app',
      },
      visible,
    );
    expect(filed.tierKind).toBe('folder');
    expect(filed.currentTierLabel).toBe('Current folder: Core');
    expect(filed.currentTierName).toBe('Core');
    expect(filed.current.map((c) => c.chatId)).toEqual([2]);
    expect(filed.other.map((c) => c.chatId)).toEqual([3, 4]);

    // Same-named chats stay distinct with their own numeric IDs and display folder labels.
    const sameName = resolveChatCandidates(
      'Design',
      { activeChatId: 1, currentFolderId: 10, currentFolderName: 'Core', currentProjectId: 1 },
      visible,
    );
    expect(sameName.current).toEqual([expect.objectContaining({ chatId: 2, folderLabel: 'Core' })]);
    expect(sameName.other).toEqual([expect.objectContaining({ chatId: 3, folderLabel: 'Web', projectId: 2 })]);

    // Unfiled active chat (currentFolderId: null) falls back to current project (projectId: 1).
    const unfiled = resolveChatCandidates(
      '',
      { activeChatId: 4, currentFolderId: null, currentProjectId: 1, currentProjectName: 'harbor-app' },
      visible,
    );
    expect(unfiled.tierKind).toBe('project');
    expect(unfiled.currentTierLabel).toBe('Current project: harbor-app');
    expect(unfiled.currentTierName).toBe('harbor-app');
    expect(unfiled.current.map((c) => c.chatId)).toEqual([1, 2]);
    expect(unfiled.other.map((c) => c.chatId)).toEqual([3]);
  });

  it('ranks exact title, prefix title, provider/model, then fuzzy with numeric ID as stable tie breaker', () => {
    const visible: ChatCandidate[] = [
      makeCandidate({ chatId: 9, title: 'QA Helper', provider: 'codex', model: 'gpt-5' }),
      makeCandidate({ chatId: 5, title: 'QA', provider: 'claude', model: 'claude-sonnet-4-5' }),
      makeCandidate({ chatId: 3, title: 'QA', provider: 'gemini', model: 'gemini-2.5-pro' }),
      makeCandidate({ chatId: 7, title: 'Build Runner', provider: 'codex', model: 'gpt-5' }),
      makeCandidate({ chatId: 8, title: 'Quick Audit', provider: 'claude', model: 'claude-sonnet-4-5' }),
    ];

    const qa = resolveChatCandidates('qa', { currentFolderId: null, currentProjectId: 1 }, visible);
    // Exact title "QA" first (sorted by chatId 3 then 5), then prefix "QA Helper" (9), then fuzzy "Quick Audit" (8).
    expect(qa.current.map((c) => c.chatId)).toEqual([3, 5, 9, 8]);

    const codex = resolveChatCandidates('codex', { currentFolderId: null, currentProjectId: 1 }, visible);
    expect(codex.current.map((c) => c.chatId)).toEqual([7, 9]);
  });

  it('builds folder labels from sidebar folders with project-name fallback', () => {
    const projects = [{ id: 1, name: 'harbor-app' }] as Project[];
    const folders = [{ id: 10, name: 'Core' }] as ProjectFolder[];
    const chats = {
      1: [
        { id: 1, projectId: 1, title: 'Live', provider: 'claude', model: null, listFolderId: 10 },
        { id: 2, projectId: 1, title: 'Unfiled', provider: 'codex', model: null, listFolderId: null },
      ] as unknown as Chat[],
    };
    const out = buildChatCandidates(projects, folders, chats);
    expect(out.map((c) => ({ id: c.chatId, folderLabel: c.folderLabel }))).toEqual([
      { id: 1, folderLabel: 'Core' },
      { id: 2, folderLabel: 'harbor-app' },
    ]);
  });

  it('formats, parses, and splits explicit numeric-ID hotlinks while rejecting unsafe schemes', () => {
    const token = formatChatHotlink(42, 'Design [v2]\nNotes');
    expect(token).toBe('[@Design v2 Notes](chat:42)');
    expect(parseChatHotlinkHref('chat:42')).toBe(42);
    expect(parseChatHotlinkHref('chat:0')).toBeNull();
    expect(parseChatHotlinkHref('javascript:alert(1)')).toBeNull();
    expect(parseChatHotlinkHref('https://example.com')).toBeNull();

    const segs = splitHotlinkText('Ask [@Design](chat:42) and [@QA](chat:9) today.');
    expect(segs).toEqual([
      { kind: 'text', text: 'Ask ' },
      { kind: 'chat', chatId: 42, label: '@Design' },
      { kind: 'text', text: ' and ' },
      { kind: 'chat', chatId: 9, label: '@QA' },
      { kind: 'text', text: ' today.' },
    ]);
  });

  it('matches configured API profile names and provider display names in search', () => {
    const projects = [{ id: 1, name: 'harbor-app' }] as Project[];
    const folders = [{ id: 10, name: 'Core' }] as ProjectFolder[];
    const profiles = [{ id: 'prof-1', name: 'Gemini Main' }];
    const chats = {
      1: [
        {
          id: 11,
          projectId: 1,
          title: 'Research',
          provider: 'api',
          model: 'gemini-2.5-pro',
          profileId: 'prof-1',
          listFolderId: 10,
        },
        { id: 12, projectId: 1, title: 'Notes', provider: 'codex', model: null, profileId: null, listFolderId: 10 },
      ] as unknown as Chat[],
    };
    const candidates = buildChatCandidates(projects, folders, chats, profiles);
    expect(candidates[0]!.profileName).toBe('Gemini Main');

    const byProfile = resolveChatCandidates('Gemini Main', { currentFolderId: 10, currentProjectId: 1 }, candidates);
    expect(byProfile.current.map((c) => c.chatId)).toEqual([11]);

    const byDisplay = resolveChatCandidates('chatgpt', { currentFolderId: 10, currentProjectId: 1 }, candidates);
    expect(byDisplay.current.map((c) => c.chatId)).toEqual([12]);
  });

  it('truncates long titles to the shared HOTLINK_LABEL_MAX so formatter and parser always round-trip', () => {
    const longTitle = 'A'.repeat(150);
    const token = formatChatHotlink(77, longTitle);
    const segs = splitHotlinkText(`See ${token} now.`);
    expect(segs).toHaveLength(3);
    expect(segs[1]).toEqual({
      kind: 'chat',
      chatId: 77,
      label: `@${'A'.repeat(HOTLINK_LABEL_MAX - 1)}`,
    });
    expect(segs[1]!.kind === 'chat' ? segs[1]!.label.length : 0).toBe(HOTLINK_LABEL_MAX);
  });

  it('uses only defined CSS tokens and avoids transition: all in chat-hotlinks.css', () => {
    const css = readFileSync(path.join(process.cwd(), 'src/components/chat-hotlinks.css'), 'utf8');
    const styles = readFileSync(path.join(process.cwd(), 'src/styles.css'), 'utf8');
    const defined = new Set([...styles.matchAll(/(--[a-z0-9-]+)\s*:/gi)].map((m) => m[1]));
    const used = [...css.matchAll(/var\((--[a-z0-9-]+)/gi)].map((m) => m[1]!);
    expect(used.length).toBeGreaterThan(0);
    for (const token of used) {
      expect(defined.has(token), `Undefined CSS token ${token}`).toBe(true);
    }
    expect(css).not.toMatch(/transition:\s*all\b/i);
  });
});

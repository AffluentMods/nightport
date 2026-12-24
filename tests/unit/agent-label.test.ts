import { describe, expect, it } from 'vitest';
import { agentLabel, genericTitle, plainNames, rowName } from '../../src/agentLabel';

const chat = (over: Partial<Parameters<typeof agentLabel>[0]>) => ({
  title: 'Harbor Game',
  provider: 'claude' as const,
  role: null,
  teamRoleName: null,
  ...over,
});
const names = ['Harbor Game', 'Shop UI'];

describe('agent labels in project mode', () => {
  it('a chat named after its project or folder is an Agent, with its model', () => {
    expect(agentLabel(chat({}), names).text).toBe('Agent · Claude');
    expect(agentLabel(chat({ title: 'Harbor Game 2', provider: 'codex' }), names).text).toBe('Agent · Codex');
    expect(agentLabel(chat({ title: 'shop ui 3', provider: 'gemini' }), names).text).toBe('Agent · Gemini');
    expect(agentLabel(chat({ title: 'New chat' }), names).text).toBe('Agent · Claude');
  });

  it('a crew role wins, then build or review, then a name I gave it', () => {
    expect(agentLabel(chat({ teamRoleName: 'Architect', role: 'build' }), names).text).toBe('Architect · Claude');
    expect(agentLabel(chat({ role: 'review', provider: 'gemini' }), names).text).toBe('Reviewer · Gemini');
    expect(agentLabel(chat({ role: 'build', provider: 'codex' }), names).text).toBe('Builder · Codex');
    expect(agentLabel(chat({ title: 'QA', provider: 'gemini' }), names).text).toBe('QA · Gemini');
  });

  it('a model profile names the model', () => {
    expect(agentLabel(chat({ provider: 'api', title: 'QA' }), names, 'Gemini Pro').text).toBe('QA · Gemini Pro');
  });

  it('names with special characters do not break the check', () => {
    expect(genericTitle('C++ (engine) 2', ['C++ (engine)'])).toBe(true);
    expect(genericTitle('Harbor Gamex', names)).toBe(false);
  });
});

describe('chat names on folder rows', () => {
  const row = (over: Partial<Parameters<typeof rowName>[0]>) => ({
    title: 'Harbor Game',
    provider: 'claude' as const,
    role: null,
    teamRoleName: null,
    claudeAccount: null,
    ...over,
  });
  it('a chat named after its folder shows its model and account, never the folder name', () => {
    expect(rowName(row({ claudeAccount: 'work' }), names)).toBe('Claude · Work');
    expect(rowName(row({ claudeAccount: 'personal', title: 'Harbor Game 2' }), names)).toBe('Claude · Personal');
    expect(rowName(row({ provider: 'gemini' }), names)).toBe('Gemini');
    expect(rowName(row({ provider: 'codex', role: 'review' }), names)).toBe('Reviewer');
    expect(rowName(row({ provider: 'api' }), names, 'Gemini Pro')).toBe('Gemini Pro');
  });
  it('a chat I named after its project keeps that name', () => {
    expect(rowName(row({ provider: 'gemini', named: true }), names)).toBe('Harbor Game');
    expect(agentLabel(chat({ provider: 'gemini', named: true }), names).text).toBe('Harbor Game · Gemini');
  });
  it('in a folder of several projects, a project name says which chat it is', () => {
    const mixed = plainNames('Side Projects', ['Lumen Notes', 'Ember Keep', 'Lumen Notes']);
    expect(rowName(row({ title: 'Lumen Notes', provider: 'gemini' }), mixed)).toBe('Lumen Notes');
    expect(plainNames('Quill app', ['Quill', 'Quill'])).toEqual(['Quill app', 'Quill']);
  });
  it('a name I gave it, or a crew role, is kept', () => {
    expect(rowName(row({ title: 'Artwork' }), names)).toBe('Artwork');
    expect(rowName(row({ teamRoleName: 'Architect' }), names)).toBe('Architect');
  });
});

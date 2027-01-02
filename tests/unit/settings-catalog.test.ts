// Nothing of Settings is lost in 2.0: every setting 1.8 had, by the name and page it had there, is on a page of today
// and found by its old name, its new one and a mistyped one. The list below is the past: it is added to, never cut.
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  OLD_PAGES,
  SETTINGS,
  SETTINGS_ANCHORS,
  SETTINGS_PAGES,
  settingsFor,
  settingsPlace,
} from '../../src/settings/catalog';
import { findSettings, mistakes } from '../../src/settings/find';

/** What it is for, its name in 1.8, its page in 1.8 (null: a page or button of its own), and its page now. */
const OF_1_8: [id: string, name: string, page: string | null, now: string][] = [
  ['simple-view', 'Simple view', 'Appearance', 'common'],
  ['your-name', 'Name', 'Devices and phone', 'common'],
  ['your-picture', 'Picture', 'Devices and phone', 'common'],
  ['accounts', 'Accounts', 'AIs and accounts', 'ais'],
  ['add-account', 'Add account', 'AIs and accounts', 'ais'],
  ['account-new-chats', 'Use for new chats', 'AIs and accounts', 'ais'],
  ['account-manage', 'Rename', 'AIs and accounts', 'ais'],
  ['account-check', 'Check all', 'AIs and accounts', 'ais'],
  ['helper-account', 'Helpers (/helper) use', 'AIs and accounts', 'ais'],
  ['setup-again', 'Guided setup', 'AIs and accounts', 'ais'],
  ['local-models', 'Local and API models', 'AIs and accounts', 'ais'],
  ['api-keys', 'API keys and model servers', 'AIs and accounts', 'ais'],
  ['other-apps', 'Let other AI apps use Nightport', 'AIs and accounts', 'ais'],
  ['setup-prompt', 'Setup prompt', 'AIs and accounts', 'ais'],
  ['versions', 'Model profiles', 'Model profiles', 'ais'],
  ['crews', 'Crews', 'Model profiles', 'ais'],
  ['about-me', 'About me', 'Memory and vault', 'ais'],
  ['my-rules', 'My rules', 'Memory and vault', 'ais'],
  ['plan-empty', 'When a plan runs out in a chat', null, 'usage'],
  ['api-cap', 'Monthly cap in dollars', null, 'usage'],
  ['tokens', 'Tokens by model', null, 'usage'],
  ['performance', 'Model performance by task', null, 'usage'],
  ['phone-app', 'Let the Nightport phone app connect', 'Devices and phone', 'phone'],
  ['phone-pair', 'Pair a phone', 'Devices and phone', 'phone'],
  ['phone-list', 'Paired phones', 'Devices and phone', 'phone'],
  ['phone-outside', 'May approve from outside my network', 'Devices and phone', 'phone'],
  ['phone-listen', 'Listen on', 'Devices and phone', 'phone'],
  ['keep-awake', 'Keep awake', null, 'phone'],
  ['account', 'Nightport account', 'Devices and phone', 'phone'],
  ['relay', 'Use the relay', 'Devices and phone', 'phone'],
  ['phone-browser', "Open Nightport in a phone's browser", 'Devices and phone', 'phone'],
  ['phone-proxy', 'HTTPS address', 'Devices and phone', 'phone'],
  ['theme', 'Theme', 'Appearance', 'look'],
  ['density', 'Density', 'Appearance', 'look'],
  ['recording', 'Recording mode', 'Recording and privacy', 'privacy'],
  ['recording-level', 'How names are disguised', 'Recording and privacy', 'privacy'],
  ['secret-files', 'Secret files', 'Recording and privacy', 'privacy'],
  ['project-tools', 'Project folder tools', 'Recording and privacy', 'privacy'],
  ['always-allowed', 'Always allowed files', 'Recording and privacy', 'privacy'],
  ['closed-folders', "Folders models can't see", 'Recording and privacy', 'privacy'],
  ['deny-rules', 'Deny rules', 'Recording and privacy', 'privacy'],
  ['fixed-rules', 'Always on', 'Recording and privacy', 'privacy'],
  ['browser', 'Let chats use my browser', 'Browser', 'tools'],
  ['browser-steps', 'Load the Nightport extension', 'Browser', 'tools'],
  ['browser-sites', 'Sites it may use without asking', 'Browser', 'tools'],
  ['images', 'Who makes images', 'Images and local AI', 'tools'],
  ['images-key', 'Gemini API key', 'Images and local AI', 'tools'],
  ['images-model', 'Model for images', 'Images and local AI', 'tools'],
  ['images-limit', 'Images a day', 'Images and local AI', 'tools'],
  ['comfy', 'ComfyUI', 'Images and local AI', 'tools'],
  ['local-helper', 'Local model', 'Images and local AI', 'tools'],
  ['voice', 'Dictation', 'Voice and Quick Ask', 'tools'],
  ['voice-with', 'Transcribe with', 'Voice and Quick Ask', 'tools'],
  ['voice-model', 'Voice model', 'Voice and Quick Ask', 'tools'],
  ['voice-words', 'Words to listen for', 'Voice and Quick Ask', 'tools'],
  ['quick-ask', 'Quick Ask', 'Voice and Quick Ask', 'tools'],
  ['quick-ask-keys', 'Shortcut', 'Voice and Quick Ask', 'tools'],
  ['quick-ask-send', 'When you send', 'Voice and Quick Ask', 'tools'],
  ['tool-servers', 'Tool servers', 'Tools and MCP', 'tools'],
  ['plugins', 'Plugins', 'Tools and MCP', 'tools'],
  ['lab', 'Use the lab in Claude chats', 'Tools and MCP', 'tools'],
  ['lab-key', 'Lab app key', 'Tools and MCP', 'tools'],
  ['project-profiles', 'Project profiles', 'Tools and MCP', 'tools'],
  ['skylark', 'Skylark', 'Tools and MCP', 'tools'],
  ['claude-desktop', 'Claude desktop app', 'Memory and vault', 'tools'],
  ['backup', 'Back up', 'Storage and backup', 'storage'],
  ['data-folder', 'Data folder', 'Storage and backup', 'storage'],
  ['update-copies', 'Copies from before updates', 'Storage and backup', 'storage'],
  ['nightport-folder', 'Folder', 'Memory and vault', 'storage'],
  ['clean-auto', 'Move old working files to the trash', 'Memory and vault', 'storage'],
  ['clean-now', 'Last cleanup', 'Memory and vault', 'storage'],
  ['chat-copies', 'Chats with their own copy', 'Storage and backup', 'storage'],
  ['auto-archive', 'Archive quiet chats automatically', 'Storage and backup', 'storage'],
  ['auto-archive-days', 'Quiet for', 'Storage and backup', 'storage'],
  ['drive', 'Google Drive asset archive', 'Storage and backup', 'storage'],
  ['updates', 'Check now', 'About and updates', 'about'],
  ['updates-quit', 'Install updates when I quit', 'About and updates', 'about'],
  ['whats-new', "What's new", 'About and updates', 'about'],
  ['discord', 'Community help', 'About and updates', 'about'],
  ['support', 'Ask a person', 'About and updates', 'about'],
  ['report', 'Debug bundle', 'About and updates', 'about'],
  ['facts', 'This copy of Nightport', 'About and updates', 'about'],
  ['get-started', 'Get started', 'AIs and accounts', 'common'],
  ['notes', 'Notes', 'Memory and vault', 'common'],
  ['skills', 'Skills', 'Memory and vault', 'common'],
  ['limits', 'Usage limits', 'Model profiles', 'common'],
  ['shortcuts', 'Keyboard shortcuts', null, 'common'],
];
const PAGES_OF_1_8 = [
  'AIs and accounts',
  'Model profiles',
  'Tools and MCP',
  'Browser',
  'Memory and vault',
  'Images and local AI',
  'Voice and Quick Ask',
  'Appearance',
  'Recording and privacy',
  'Devices and phone',
  'Storage and backup',
  'About and updates',
];
/** Every id a link into Settings could have in 1.8, a page's own id too. */
const LINKS_OF_1_8 =
  'settings-connect settings-voice settings-quickask settings-connections voice-settings settings-subscriptions settings-models settings-keys settings-claude-accounts settings-profiles settings-crews settings-workspace settings-folder settings-recording settings-appearance settings-safety quick-ask-settings mcp-servers project-profiles lab-for-claude browser-settings settings-images settings-profile settings-phone desktop-link settings-storage settings-copies settings-auto-archive settings-updates settings-about connections profiles tools browser folder images voice appearance safety phone storage about'.split(
    ' ',
  );

const files = (dir: string): string =>
  readdirSync(dir, { withFileTypes: true, recursive: true })
    .filter((f) => f.isFile() && f.name.endsWith('.tsx'))
    .map((f) => readFileSync(path.join(f.parentPath, f.name), 'utf8'))
    .join('\n');
const SCREEN = files('src');

describe('every setting of 1.8', () => {
  it.each(OF_1_8)('%s ("%s")', (id, name, page, now) => {
    const s = SETTINGS.find((e) => e.id === id)!;
    expect(s, 'in the list of today').toBeDefined();
    expect(s.was ?? s.name).toBe(name);
    expect(s.from ? OLD_PAGES[s.from]!.label : null).toBe(page);
    expect(s.page).toBe(now);
    const all = settingsFor('private');
    for (const asked of [name, s.name, name.toUpperCase()]) expect(findSettings(asked, all), asked).toContain(s);
    // The page it was on finds it too.
    if (page) expect(findSettings(page, all), page).toContain(s);
  });

  it('is found with a letter wrong', () => {
    const all = settingsFor('public');
    for (const s of all)
      for (const name of [s.name, s.was ?? s.name]) {
        const word = name.split(/[^A-Za-z]+/).sort((a, b) => b.length - a.length)[0]!;
        if (word.length < 6) continue;
        const wrong = word.slice(0, 2) + word.slice(3);
        expect(findSettings(wrong, all), `${wrong} for ${name}`).toContain(s);
      }
  });

  it('comes first for its own name', () => {
    const all = settingsFor('private');
    for (const s of all) expect(findSettings(s.name, all)[0]!.name, s.name).toBe(s.name);
  });
});

describe('the list of settings', () => {
  it('has one id each, and a place the screen has', () => {
    expect(new Set(SETTINGS.map((s) => s.id)).size).toBe(SETTINGS.length);
    for (const s of SETTINGS)
      for (const at of [s.at, s.part]) {
        const id = at.match(/^#(.+)$/)?.[1] ?? at.match(/data-testid="(.+)"/)![1]!;
        expect(SCREEN.includes(`"${id}"`) || SCREEN.includes(`'${id}'`), `${s.id}: ${at}`).toBe(true);
      }
  });

  it('leaves the private ones out of the public app', () => {
    const open = settingsFor('public').map((s) => s.id);
    expect(open).not.toContain('lab');
    expect(open).not.toContain('phone-proxy');
    expect(findSettings('homelab', settingsFor('public'))).toEqual([]);
  });

  it('answers plain questions, and nothing for nothing', () => {
    const first = (q: string) => findSettings(q, settingsFor('public'))[0]?.id;
    expect(first('dark mode')).toBe('theme');
    expect(first('bigger letters')).toBe('text-size');
    expect(first('deny rules')).toBe('deny-rules');
    expect(first('pair a phone')).toBe('phone-pair');
    expect(first('how do I hide names')).toMatch(/^recording/);
    expect(first('mcp server')).toBe('tool-servers');
    expect(first('openrouter')).toBe('api-keys');
    expect(first('back up')).toBe('backup');
    expect(first('notfications')).toBe('notices');
    expect(first('   ')).toBeUndefined();
    expect(first('zzqqxx')).toBeUndefined();
  });

  it('counts a swapped letter as one mistake', () => {
    expect(mistakes('thmee', 'theme', 2)).toBe(1);
    expect(mistakes('theme', 'theme', 2)).toBe(0);
    expect(mistakes('a', 'theme', 2)).toBe(3);
  });
});

describe('old links', () => {
  it('open the page their part is on now', () => {
    for (const id of LINKS_OF_1_8) {
      const place = settingsPlace(id);
      expect(place, id).not.toBeNull();
      expect(SETTINGS_PAGES.map((p) => p.id)).toContain(place!.page);
      if (place!.at) expect(SCREEN, `${id}: ${place!.at}`).toMatch(new RegExp(`['"]${place!.at.slice(1)}['"]`));
    }
    expect(settingsPlace('voice-settings')).toEqual({ page: 'tools', at: '#settings-voice' });
    expect(settingsPlace('settings-workspace')).toEqual({ page: 'storage', at: '#settings-folder' });
    expect(settingsPlace('appearance')?.page).toBe('look');
    expect(settingsPlace('about')).toEqual({ page: 'about', at: null });
    expect(settingsPlace('nothing-like-it')).toBeNull();
    expect(settingsPlace('constructor')).toBeNull();
  });

  it('knows every page of 1.8 by its name', () => {
    expect(
      Object.values(OLD_PAGES)
        .map((p) => p.label)
        .sort(),
    ).toEqual([...PAGES_OF_1_8].sort());
    for (const at of Object.keys(SETTINGS_ANCHORS)) expect(settingsPlace(at)?.page).toBe(SETTINGS_ANCHORS[at]);
  });
});

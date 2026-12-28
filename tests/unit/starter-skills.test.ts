import { describe, expect, it } from 'vitest';
import { BUILTIN_SKILLS } from '../../electron/skills/builtin';
import { skillChanges, skillTitle, starterSkills } from '../../src/getStarted/starterSkills';
import type { Focus } from '../../src/getStarted/recommend';

const ALL: Focus[] = ['phone-app', 'website', 'software', 'mobile-games', 'roblox', 'research'];
const now = () => BUILTIN_SKILLS.map((s) => ({ name: s.name, mode: s.mode as string }));

describe('the skills that go with what I build', () => {
  it('are all skills Nightport has, three at most for one pick, and none that is ready anyway', () => {
    for (const f of ALL) {
      const picked = starterSkills([f]);
      expect(picked.length).toBeLessThanOrEqual(3);
      for (const name of picked) {
        const skill = BUILTIN_SKILLS.find((s) => s.name === name);
        expect(skill?.mode, name).toBe('fits');
        expect(skillTitle(name)).toBe(skill!.title);
      }
    }
  });

  it('are turned on by a pick and back off when it goes, but not while another pick wants them', () => {
    const skills = now();
    const set = (names: string[], mode: string) => {
      for (const s of skills) if (names.includes(s.name)) s.mode = mode;
    };
    const both = skillChanges(['phone-app', 'website'], skills, []);
    expect(both.on).toEqual([
      'design-a-screen',
      'store-screenshots',
      'release-readiness',
      'accessibility-check',
      'clear-wording',
    ]);
    set(both.on, 'always');
    const one = skillChanges(['website'], skills, both.mine);
    expect(one.off).toEqual(['store-screenshots', 'release-readiness']);
    expect(one.on).toEqual([]);
    set(one.off, 'fits');
    expect(skillChanges([], skills, one.mine)).toEqual({
      on: [],
      off: ['design-a-screen', 'accessibility-check', 'clear-wording'],
      mine: [],
    });
  });

  it('leave alone what I set myself', () => {
    const skills = now().map((s) =>
      s.name === 'clear-wording' ? { ...s, mode: 'off' } : s.name === 'design-a-screen' ? { ...s, mode: 'always' } : s,
    );
    const r = skillChanges(['website'], skills, []);
    expect(r.on).toEqual(['accessibility-check']);
    expect(r.mine).toEqual(['accessibility-check']);
    // One it turned on that I set to Off since stays off.
    expect(skillChanges([], [{ name: 'accessibility-check', mode: 'off' }], r.mine).off).toEqual([]);
  });
});

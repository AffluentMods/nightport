---
id: SYS-01
type: moc
domain: system
status: active
last_verified: 2026-12-13
review_cycle_days: 30
description: 'What this vault covers today, what is missing, and how each part is checked.'
when_to_use: 'When a task needs knowledge the indexes do not list, or before trusting a card for something new.'
tags:
  - system
---

# Coverage map

| Area | Where | Cards | Verification status |
| --- | --- | --- | --- |
| Design, retention, economy, monetization policy, store page, launch, quality tiers | [the playbook](../00-ai-manifest.md) | 36 rule cards in 15 chapters (+ 1 template) | Documented / sources cited; not Studio runtime-verified |
| Code patterns (data, purchases, remotes, rounds, input, UI, audio, teleports, streaming, juice, AI, MemoryStore, anti-exploit, analytics) | [20 Code patterns](../20-patterns/_20-patterns-moc.md) | 25 | Draft, `studio_verified: no`; static-checked / doc-backed, not run in Studio |
| Gotchas (deprecated APIs, races, security holes) | [30 Gotchas](../30-gotchas/_30-gotchas-moc.md) | 50 | Draft, `studio_verified: no`; static-checked where code is shown, not run in Studio |
| Genre blueprints (picking a genre, RNG collection, merge tower defense, .io arena, eat and grow, steal a thing, co-op cooking, crowd runner, party arcade, co-op extraction horror, tycoon/dropper, obby, RNG/pet collector, PvP brawler) | [40 Genre blueprints](../40-genres/_40-genres-moc.md) | 14 | B-01..B-09 cite documented 2026 builds; B-10..B-14 are unverified starting hypotheses (`studio_verified: no`) |
| Craft (quality bar, feature briefs, animation, cutscenes, boss fights, VFX, UI polish, sound) | [craft index](../craft/_index.md) | 8 craft cards + 1 index | Practice notes; API signatures doc-backed, not Studio runtime-verified |

## Not covered yet

- Roleplay and open-world simulation genre blueprints.
- Worked reference games built and tested end to end in Studio.
- Per-device HUD maps (exact rects for phone, tablet, desktop and console), Part-built art rules, and price ladders in full: not yet distilled into cards.
- ECS, Actors and parallel Luau; localization.
- Studio runtime verification of every code card (`studio_verified: no` until run in an isolated test place).

## Where house rules may differ

These cards give general advice. A studio's own rules in `knowledge/human/` win for its games. Known differences seen so far:

- Sound: the cards recommend the Audio API (P-18); a house may build on Sound and SoundGroups with Roblox library sounds only.
- UI: the cards use Scale sizes and a StyleSheet (P-17); a house may use offset sizes with one UIScale per group and its own token file.
- Text size: R-05.02 says at least 16 px; a house may set a 14 dp floor with a fixed type scale.
- Data: P-07 uses ProfileStore; a house may hand-roll session locks with UpdateAsync. Never run both on one key.
- Live ops: R-12.02 says minor updates every 2 to 4 weeks; RNG genres usually ship content weekly (B-02).
- Uploads: some houses ship no uploaded meshes or audio at all, which makes the Blender and texture chapters optional.

When a task needs something here that is not covered, say so in the deliverable and check the Roblox Creator Docs directly. Put new raw material in `00-inbox/raw/`.

## Review checklist

- [ ] Counts above match the indexes.

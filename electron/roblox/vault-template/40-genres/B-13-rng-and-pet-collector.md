---
id: B-13
type: blueprint-card
domain: genres
status: draft
studio_verified: no
last_verified: 2026-12-19
review_cycle_days: 180
description: 'RNG, aura, and pet collector blueprint: tactile roll spectacle, pity timers, index rewards, safe trading, and PolicyService compliance.'
when_to_use: 'Designing an RNG roller, pet hatcher, gacha simulator, or rarity collection game.'
tags:
  - playbook/roblox
  - genre/rng
  - policy
---

# B-13 RNG and pet collector

**Blueprint.** Treat the tuning below as starting hypotheses. Record one tested build's choices after playtesting.

## Core loop

1. **Roll / Hatch (3 to 8 s):** One big centered button. Suspenseful spin/crack animation, rising pitch SFX, and dramatic VFX burst (`P-21`) scaled to rarity tier (Common -> Mythic -> Secret).
2. **Equip & flex (60 s):** Equip best pets/auras immediately (auto-equip best toggle), see visible power/income jump and visual aura around avatar in the hub.
3. **Craft, merge & index (15+ min):** Fuse duplicates into Golden/Rainbow/Void variants, fill the Collection Index for permanent luck bonuses, and chase server-announced Secret drops.

## Policy and fairness (mandatory)

- Always gate paid random eggs/rolls behind `PolicyService:GetPolicyInfoForPlayerAsync().ArePaidRandomItemsRestricted` (`R-03.01`, `R-03.02`, `P-11`).
- Display exact drop probabilities visibly before any paid roll.
- Include a soft **pity counter** (e.g. guaranteed Epic every 25 rolls, Mythic every 250) so unlucky streaks never feel rigged.

## Traps

- No inventory auto-delete filter: players hit inventory cap in 4 minutes and rage-quit.
- Server-wide chat spam on Common/Rare rolls: reserve global banners strictly for 1-in-10,000+ drops.
- Trading without atomic server-side lock (`P-07`): dupes destroy the economy overnight.

## Limits

- Paid random items are legally restricted in several regions (e.g. Belgium, Netherlands, UK under-18 rules): always offer direct-purchase passes/cosmetics alongside free-earned rolls.
- Unverified starting hypotheses (`studio_verified: no`): validate pity curves, roll cadence, and PolicyService gating in Studio playtests before locking numbers.

## Tests that pay off

Play through the checklist below on mobile and desktop, recording where players fail or leave.

## Review checklist

- [ ] `PolicyService` blocks paid random purchases for restricted players (`P-11`).
- [ ] Exact odds are displayed in UI and pulled from the same server drop table.
- [ ] Auto-delete by rarity and Equip Best work in 1 click.

Back to [the index](_40-genres-moc.md).

---
id: SYS-00
type: manifest
domain: system
status: active
last_verified: 2026-12-13
review_cycle_days: 90
description: 'Read first: what this vault holds, what to open and in what order, and the rules for every task.'
when_to_use: 'At the start of every task in this game, before opening any other note.'
tags:
  - system
---

# Read this first

This game's knowledge vault. Two halves: `knowledge/human/` is the owner's and is read-only for every model (vision, style, quality bar, do-not-touch). `knowledge/agent/` is yours to read and write. When they disagree, the owner's half wins.

## Search order

1. This file, then the one chapter index (`_NN-...-moc.md`) a task touches. Each index is one line per rule.
2. Open only the rule cards the task needs (`R-NN.NN-...md`). Never load the whole playbook.
3. Search the vault (or ripgrep) when a concept uses other words than the index.

For craft (animation, boss fights, VFX, UI polish, sound, feature briefs) start at [craft/\_index.md](craft/_index.md). Roblox engineering basics are also summed up in `playbook.md`.

## The playbook

- [01 First five minutes](10-playbook/01-first-five-minutes/_01-first-five-minutes-moc.md): Loading, streaming, the first-time user experience, and what retention numbers are normal.
- [02 Core loop](10-playbook/02-core-loop/_02-core-loop-moc.md): The three nested loops and a session that clears 10 minutes.
- [03 Rarity and RNG](10-playbook/03-rarity-and-rng/_03-rarity-and-rng-moc.md): Paid random items policy and PolicyService checks.
- [04 Progression and economy](10-playbook/04-progression-and-economy/_04-progression-and-economy-moc.md): Two currencies, faucets matched by sinks, and pacing audits.
- [05 UI and HUD](10-playbook/05-ui-and-hud/_05-ui-and-hud-moc.md): Cross-platform layout, thumb zones, touch targets and styling.
- [06 World and look](10-playbook/06-world-and-look/_06-world-and-look-moc.md): Triangle and drawcall budgets, collision and shadows.
- [07 Characters, VFX and assets](10-playbook/07-characters-vfx-assets/_07-characters-vfx-assets-moc.md): Texture caps, trim sheets, and keeping binaries out of the vault.
- [08 Mobile](10-playbook/08-mobile/_08-mobile-moc.md): Device-tier memory budgets (2 GB and 3-4 GB phones) and live console profiling.
- [09 Shops and monetization](10-playbook/09-shops-and-monetization/_09-shops-and-monetization-moc.md): Creator Rewards, managed pricing and ProcessReceipt.
- [10 Retention and social](10-playbook/10-retention-and-social/_10-retention-and-social-moc.md): Cohorts, benchmarks and the social systems that hold D30.
- [11 Thumbnails and storefront](10-playbook/11-thumbnails-and-storefront/_11-thumbnails-and-storefront-moc.md): Discovery signals, QPTR and thumbnail personalization.
- [12 Live ops and launch](10-playbook/12-live-ops-and-launch/_12-live-ops-and-launch-moc.md): Publishing prerequisites and update and event cadence.
- [13 Building it right](10-playbook/13-building-it-right/_13-building-it-right-moc.md): Rojo tier, toolchain and CI, data safety, remotes, and the Studio MCP loop.
- [14 Blender pipeline](10-playbook/14-blender-pipeline/_14-blender-pipeline-moc.md): Scene setup, orientation and the export spec gate.
- [15 Quality tiers](10-playbook/15-quality-tiers/_15-quality-tiers-moc.md): Tier 1 quick-ship viral tests, Tier 2 AA evergreen games, Tier 3 flagship studio production, and how to graduate a hit.

## Code patterns, gotchas and genres

- [20 Code patterns](20-patterns/_20-patterns-moc.md): --!strict Luau for data, purchases, remotes, rounds, input, UI, audio, teleports and streaming. Open before writing game code.
- [30 Gotchas](30-gotchas/_30-gotchas-moc.md): deprecated APIs, races and security holes. Check a diff against it before handing in a build.
- [40 Genre blueprints](40-genres/_40-genres-moc.md): picking a genre, then one card per genre with its loop, numbers from a tested build, money and traps.
- [Coverage map](01-system/coverage-map.md): what the vault covers, what it does not yet, and how each part is checked.

## Rules for every task

- Before any Studio action, run `list_roblox_studios`, select and explicitly target the current `studio_id`, verify the target place plus `ReplicatedStorage/NightportMarker` `GameId` for adopted games, stop on ambiguity or mismatch, reselect `studio_id` after close/reopen or reconnect, and take local-first checkpoints (Git commit + local `.rbxl`/`.rbxlx` snapshot); Nightport's approval cards guard Studio writes (R-13.03).
- Check every number the cards name, and say pass or fail in the deliverable, with the card ids you used.
- A card past its `review_cycle_days` since `last_verified` is stale: say so and check its sources before relying on it. Never edit a card's rule silently: change `status` to `needs-review` and write what changed in `00-inbox/`.
- New raw material (DevForum posts, doc changes, teardowns) goes in `00-inbox/raw/` unchanged. Distill it into cards weekly.
- A non-obvious decision gets a numbered record in `50-decisions/` (template in `01-system/templates/adr.md`). Records are never rewritten: a new one supersedes the old.
- Keep binaries (.fbx, .blend, .rbxm, large images) out of `knowledge/` (R-07.02).
- Finished or superseded notes move to `90-archive/`. Bulk logs go in `.archive/`, which Obsidian does not index.

## Frontmatter on every card

`id`, `type` (manifest, rule-card, pattern-card, gotcha-card, blueprint-card, sop, adr, moc, craft-card, source), `domain`, `status` (draft, active, needs-review, superseded, archived), `last_verified` (YYYY-MM-DD), `review_cycle_days` (90 for Roblox policy and APIs, 180 to 365 for lasting practice), `description` (under 150 characters: what the card says), `when_to_use` (under 300 characters: the tasks it is for), `tags`.

Pattern and gotcha cards (plus unverified blueprints) carry `studio_verified: no` until their code or tuning has been verified in Roblox Studio. Every card has `## Traps`, `## Limits` and `## Review checklist`, stays under 12,000 characters, and links with standard Markdown links (`[text](path.md)`), not wikilinks. Search the `description` and `when_to_use` lines to pick cards without opening them.

Cards were compiled on 2026-12-12 (with later additions dated per card) from documented creator sources and vault research. Each card lists its sources; numbers marked practitioner, third-party, or starting hypothesis are not Roblox limits or Studio runtime proofs.

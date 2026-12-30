---
id: G-012
type: gotcha-card
domain: data
status: draft
last_verified: 2026-12-13
review_cycle_days: 90
description: 'Per-player keys use the UserId in a fixed pattern, never names or random ids.'
when_to_use: 'Designing any saved data.'
studio_verified: no
tags:
  - gotcha/roblox
---

# G-012 DataStore keys from names

**Gotcha.** Names change and random ids cannot be found again; erasure requests then cannot reach the data.

## Do this instead

Build keys from the UserId with a fixed pattern (User\_{UserId}) and register that pattern as an RTBF template (P-07).

## Traps

- Several players in one key: automated erasure does not cover it.

## Limits

- The code here is type-checked in --!strict against Roblox's API definitions and format-checked (static Luau check); blocks marked to run were executed in standalone Luau. It has not been run in Studio yet (`studio_verified: no`): test it in a throwaway place first.

## Review checklist

- [ ] Every per-player key is User\_{UserId} or another static pattern with the UserId.

## Sources

- Right to be forgotten, Roblox Creator Docs: https://create.roblox.com/docs/cloud-services/data-stores/right-to-be-forgotten

Back to [the index](_30-gotchas-moc.md).

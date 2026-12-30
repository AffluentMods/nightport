---
id: G-045
type: gotcha-card
domain: testing
status: draft
last_verified: 2026-12-13
review_cycle_days: 180
description: 'Studio purchases do not persist and Studio data must use its own store.'
when_to_use: 'Testing saves and purchases.'
studio_verified: no
tags:
  - gotcha/roblox
---

# G-045 Studio is not the live game for data and purchases

**Gotcha.** Pass and product purchases in Studio are simulated and do not persist; Studio needs "Enable Studio Access to API Services" for DataStores, and should use a separate store so tests never touch real saves.

## Do this instead

Use a Studio-only data store name, keep item ids at 0 for TEST buttons in Studio, and do the final money test in a private live server with a second account.

## Traps

- A Studio test that "passed" a purchase proves nothing about the live receipt flow.

## Limits

- Field lesson from 2026 game builds; confirm in Studio before relying on it.
- The code here is type-checked in --!strict against Roblox's API definitions and format-checked (static Luau check); blocks marked to run were executed in standalone Luau. It has not been run in Studio yet (`studio_verified: no`): test it in a throwaway place first.

## Review checklist

- [ ] Studio writes to a separate data store.

## Sources

- Data stores, Roblox Creator Docs: https://create.roblox.com/docs/cloud-services/data-stores
- Testing purchases, Roblox Creator Docs: https://create.roblox.com/docs/production/monetization/developer-products

Back to [the index](_30-gotchas-moc.md).

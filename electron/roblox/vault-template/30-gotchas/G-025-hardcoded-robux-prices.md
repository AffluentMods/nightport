---
id: G-025
type: gotcha-card
domain: monetization
status: draft
last_verified: 2026-12-13
review_cycle_days: 90
description: 'Robux prices are per player: read them at runtime, never type them in.'
when_to_use: 'Shop UI, product buttons, pass prompts.'
studio_verified: no
tags:
  - gotcha/roblox
---

# G-025 Hard-coded Robux prices are wrong for most players

**Gotcha.** Regional pricing and price tests change what each player pays; a price typed into the UI shows the wrong number and managed pricing asks you to remove it.

## Do this instead

Read prices at runtime on the client with GetProductInfoAsync or GetDeveloperProductsAsync (P-09).

## Traps

- Caching prices for the whole server: they are per player.

## Limits

- The code here is type-checked in --!strict against Roblox's API definitions and format-checked (static Luau check); blocks marked to run were executed in standalone Luau. It has not been run in Studio yet (`studio_verified: no`): test it in a throwaway place first.

## Review checklist

- [ ] No Robux price is typed into UI or code.

## Sources

- Regional pricing, Roblox Creator Docs: https://create.roblox.com/docs/production/monetization/regional-pricing
- Managed pricing, Roblox Creator Docs: https://create.roblox.com/docs/production/monetization/managed-pricing

Back to [the index](_30-gotchas-moc.md).

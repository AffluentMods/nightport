---
id: G-026
type: gotcha-card
domain: monetization
status: draft
last_verified: 2026-12-13
review_cycle_days: 90
description: 'Grant developer products only in ProcessReceipt, never on prompt finished.'
when_to_use: 'Any developer product code.'
studio_verified: no
tags:
  - gotcha/roblox
---

# G-026 PromptProductPurchaseFinished is not a purchase

**Gotcha.** It fires when the prompt closes; granting there gives free items to anyone who can fire or fake it, and misses real purchases.

## Do this instead

Grant only in ProcessReceipt (P-09).

## Traps

- Showing a "thanks" message is fine there; granting is not.

## Limits

- The code here is type-checked in --!strict against Roblox's API definitions and format-checked (static Luau check); blocks marked to run were executed in standalone Luau. It has not been run in Studio yet (`studio_verified: no`): test it in a throwaway place first.

## Review checklist

- [ ] No grant code outside ProcessReceipt.

## Sources

- Developer products, Roblox Creator Docs: https://create.roblox.com/docs/production/monetization/developer-products

Back to [the index](_30-gotchas-moc.md).

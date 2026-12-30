---
id: G-027
type: gotcha-card
domain: monetization
status: draft
last_verified: 2026-12-13
review_cycle_days: 90
description: 'Use GetProductInfoAsync and the Async ownership calls; the old ones are deprecated.'
when_to_use: 'Any shop or product info code.'
studio_verified: no
tags:
  - gotcha/roblox
---

# G-027 Deprecated MarketplaceService calls

**Gotcha.** GetProductInfo, PlayerOwnsAsset, PlayerOwnsBundle and PromptPremiumPurchase are deprecated.

## Do this instead

Use GetProductInfoAsync, the Async ownership calls, and PromptRobloxSubscriptionPurchase.

```luau
--!strict
local MarketplaceService = game:GetService("MarketplaceService")
local ok, info =
	pcall(MarketplaceService.GetProductInfoAsync, MarketplaceService, 123, Enum.InfoType.Product)
if ok then
	print(info.PriceInRobux)
end
```

## Traps

- Copying old tutorials: most still use GetProductInfo.

## Limits

- The code here is type-checked in --!strict against Roblox's API definitions and format-checked (static Luau check); blocks marked to run were executed in standalone Luau. It has not been run in Studio yet (`studio_verified: no`): test it in a throwaway place first.

## Review checklist

- [ ] No deprecated MarketplaceService calls.

## Sources

- MarketplaceService, Roblox Creator Docs: https://create.roblox.com/docs/reference/engine/classes/MarketplaceService

Back to [the index](_30-gotchas-moc.md).

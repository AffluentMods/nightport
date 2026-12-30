---
id: P-09
type: pattern-card
domain: monetization
status: draft
last_verified: 2026-12-13
review_cycle_days: 90
description: 'One ProcessReceipt for every product: grant, record the PurchaseId in the saved profile, then return PurchaseGranted.'
when_to_use: 'Selling anything repeatable for Robux: currency packs, potions, boosts, revives.'
studio_verified: no
tags:
  - pattern/roblox
---

# P-09 Developer products granted once and only once

**Pattern.** Set MarketplaceService.ProcessReceipt once, in one server script, and handle every product there. Skip a PurchaseId already recorded, grant the item into the player's loaded profile, record the PurchaseId with it, and only then return PurchaseGranted. Anything unsure returns NotProcessedYet.

## Code

```luau
--!strict
local MarketplaceService = game:GetService("MarketplaceService")
local Players = game:GetService("Players")

type Data = { Coins: number, Purchases: { string } }
local getData: (Player) -> Data? = nil :: any -- the accessor from P-07

local GRANTS: { [number]: (Data) -> () } = {
	[123456789] = function(data: Data) -- 500 coins; use your product ids
		data.Coins += 500
	end,
}

MarketplaceService.ProcessReceipt = function(
	receipt: { [string]: any }
): Enum.ProductPurchaseDecision
	local player = Players:GetPlayerByUserId(receipt.PlayerId)
	if not player then
		return Enum.ProductPurchaseDecision.NotProcessedYet -- Roblox asks again when they rejoin
	end
	local data = getData(player)
	if not data then
		return Enum.ProductPurchaseDecision.NotProcessedYet -- profile not loaded yet
	end
	local purchaseId = tostring(receipt.PurchaseId)
	if table.find(data.Purchases, purchaseId) then
		return Enum.ProductPurchaseDecision.PurchaseGranted -- already granted
	end
	local grant = GRANTS[receipt.ProductId]
	if not grant then
		warn(`No grant for product {receipt.ProductId}`)
		return Enum.ProductPurchaseDecision.NotProcessedYet
	end
	grant(data)
	table.insert(data.Purchases, purchaseId)
	-- Keep the list bounded: the newest few hundred ids are enough to catch repeats.
	if #data.Purchases > 300 then
		table.remove(data.Purchases, 1)
	end
	return Enum.ProductPurchaseDecision.PurchaseGranted
end
```

Prices: never type a price into the UI. Read it at runtime from a client script with `MarketplaceService:GetProductInfoAsync(id, Enum.InfoType.Product)` (`PriceInRobux`), or all products with `GetDeveloperProductsAsync()`: regional pricing and price tests change what each player pays. `GetProductInfo` (no Async) is deprecated.

## Traps

- Granting in PromptProductPurchaseFinished: it fires when the prompt closes, not when Roblox charged. Only ProcessReceipt grants.
- Setting ProcessReceipt in two scripts: only one callback exists, the last one wins, and the other products are never granted.
- Returning PurchaseGranted before the grant is in saved data: a crash loses a paid item.
- The same purchase can run on two servers at once (a fast rejoin): the session lock in P-07 is what stops a double grant.
- No time-based retry: a NotProcessedYet receipt comes back only when the player buys again or rejoins.

## Limits

- MarketplaceService:BindReceiptHandler(Enum.ReceiptType.DeveloperProduct, handler, productIds?) is a newer alternative; receipts it does not take fall through to ProcessReceipt.
- Developer product prices are 1 to 1,000,000,000 Robux. Cross-game developer product sales are disabled since May 30, 2026.
- The code here is type-checked in --!strict against Roblox's API definitions and format-checked (static Luau check); blocks marked to run were executed in standalone Luau. It has not been run in Studio yet (`studio_verified: no`): test it in a throwaway place first.

## Review checklist

- [ ] Exactly one ProcessReceipt, covering every product id.
- [ ] PurchaseIds are stored with the grant in the same saved profile.
- [ ] Every price on screen comes from GetProductInfoAsync or GetDeveloperProductsAsync at runtime.

## Sources

- MarketplaceService, Roblox Creator Docs: https://create.roblox.com/docs/reference/engine/classes/MarketplaceService
- Developer products, Roblox Creator Docs: https://create.roblox.com/docs/production/monetization/developer-products
- Regional pricing, Roblox Creator Docs: https://create.roblox.com/docs/production/monetization/regional-pricing

Back to [the index](_20-patterns-moc.md).

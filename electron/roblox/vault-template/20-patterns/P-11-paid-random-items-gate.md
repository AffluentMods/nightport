---
id: P-11
type: pattern-card
domain: monetization
status: draft
last_verified: 2026-12-13
review_cycle_days: 90
description: 'Odds tables that sum to exactly 100 percent, shown before any spend, and a PolicyService check that blocks restricted players.'
when_to_use: 'Any egg, crate, spin, gacha, luck boost or pity system paid for with Robux or currency bought with Robux.'
studio_verified: no
tags:
  - pattern/roblox
---

# P-11 Paid random items: odds that add up, and the PolicyService gate

**Pattern.** Every paid random item has one odds table in code; a test proves it sums to 100 percent. The shop shows every outcome with its percent before purchase. The server asks PolicyService once per player and, where paid random items are restricted, gives them an allowed path instead.

## Code

The odds check (pure; this block runs in the check):

```luau run
--!strict
type Outcome = { item: string, weight: number }

-- Percent per outcome, rounded to 4 decimals, and whether they add up to exactly 100.
local function percents(table_: { Outcome }): ({ [string]: number }, boolean)
	local total = 0
	for _, o in table_ do
		total += o.weight
	end
	local out: { [string]: number } = {}
	local sum = 0
	for _, o in table_ do
		local p = math.floor(o.weight / total * 1e6 + 0.5) / 1e4
		out[o.item] = p
		sum += p
	end
	return out, math.abs(sum - 100) < 1e-6
end

local EGG: { Outcome } = {
	{ item = "Cat", weight = 60 },
	{ item = "Fox", weight = 30 },
	{ item = "Dragon", weight = 9 },
	{ item = "Void Dragon", weight = 1 },
}
local shown, adds = percents(EGG)
assert(adds, "odds must add up to 100 percent")
assert(shown["Void Dragon"] == 1, "rare odds shown as 1 percent")
print("odds ok")
```

The gate on the server:

```luau
--!strict
local PolicyService = game:GetService("PolicyService")

local restricted: { [Player]: boolean } = {}

local function paidRandomRestricted(player: Player): boolean
	if restricted[player] == nil then
		local ok, info = pcall(PolicyService.GetPolicyInfoForPlayerAsync, PolicyService, player)
		-- Fail closed: if the check fails, treat the player as restricted.
		restricted[player] = not ok or (info :: any).ArePaidRandomItemsRestricted == true
	end
	return restricted[player]
end

return paidRandomRestricted
```

For a restricted player, use one of Roblox's allowed treatments: a free earnable path, a fixed disclosed order, direct purchase priced at expected value, hiding the item, blocking with a message, or moving them out of the area. If `IsPaidItemTradingAllowed` is false, they may not trade paid random outcomes.

## Traps

- Odds shown only behind a bare info icon: the control must be labeled (Info or Details) and shown before the spend.
- Luck boosts and pity systems count: show the boosted odds numerically while they are active.
- Currency bought with Robux makes the item paid, even if the egg costs only that currency.
- Caching policy info across sessions: ask on each join.

## Limits

- GetPolicyInfoForPlayerAsync errors if more than 100 calls wait at once: cache per player per session.
- The code here is type-checked in --!strict against Roblox's API definitions and format-checked (static Luau check); blocks marked to run were executed in standalone Luau. It has not been run in Studio yet (`studio_verified: no`): test it in a throwaway place first.

## Review checklist

- [ ] Every paid random table has a test that it sums to 100 percent.
- [ ] Every outcome and percent is visible before purchase.
- [ ] Restricted players get an allowed treatment, and the check fails closed.

## Sources

- Paid random items policy, Roblox Creator Docs: https://create.roblox.com/docs/production/monetization/paid-random-items
- PolicyService, Roblox Creator Docs: https://create.roblox.com/docs/reference/engine/classes/PolicyService

Back to [the index](_20-patterns-moc.md).

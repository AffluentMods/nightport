---
id: P-10
type: pattern-card
domain: monetization
status: draft
last_verified: 2026-12-13
review_cycle_days: 90
description: 'Check UserOwnsGamePassAsync on the server whenever access matters, grant on PromptGamePassPurchaseFinished there, never trust the client.'
when_to_use: 'Selling a one-time privilege for Robux: VIP, double coins, a tool, an area.'
studio_verified: no
tags:
  - pattern/roblox
---

# P-10 Game passes checked on the server, every time

**Pattern.** A game pass is a lasting privilege the game grants itself. The server checks ownership when the player joins and every time access matters, and listens to PromptGamePassPurchaseFinished on the server to grant a pass bought mid-session.

## Code

```luau
--!strict
local MarketplaceService = game:GetService("MarketplaceService")
local Players = game:GetService("Players")

local VIP_PASS = 987654321 -- the pass id (not an asset id)

local function owns(player: Player, passId: number): boolean
	local ok, result =
		pcall(MarketplaceService.UserOwnsGamePassAsync, MarketplaceService, player.UserId, passId)
	return ok and result == true
end

local function applyVip(player: Player)
	player:SetAttribute("VIP", true)
end

Players.PlayerAdded:Connect(function(player: Player)
	if owns(player, VIP_PASS) then
		applyVip(player)
	end
end)

MarketplaceService.PromptGamePassPurchaseFinished:Connect(
	function(player: Player, passId: number, purchased: boolean)
		if purchased and passId == VIP_PASS then
			applyVip(player)
		end
	end
)
```

The client may show the prompt (`PromptGamePassPurchase(player, passId)`), but the server decides who has the privilege.

## Traps

- A client-side ownership check decides nothing: exploiters change client values.
- A pass bought outside the game mid-session can take minutes to show up in UserOwnsGamePassAsync; it is always fresh on the next join.
- Free trials: UserOwnsGamePassAsync is true during a trial, and PromptGamePassPurchaseFinished also fires when a trial starts. Before a permanent reward (items kept forever), check real ownership with MarketplaceService:GetPassOwnershipAsync (its Owned field).
- Passes from other games cannot be prompted.

## Limits

- GetPassOwnershipAsync is newer than the type definitions this card was checked against, so it is described here, not in the code.
- The code here is type-checked in --!strict against Roblox's API definitions and format-checked (static Luau check); blocks marked to run were executed in standalone Luau. It has not been run in Studio yet (`studio_verified: no`): test it in a throwaway place first.

## Review checklist

- [ ] Ownership is checked on the server on join and wherever the privilege is used.
- [ ] Mid-session purchases are granted from the server event.
- [ ] Permanent rewards check Owned, not only trial access.

## Sources

- Passes, Roblox Creator Docs: https://create.roblox.com/docs/production/monetization/passes
- MarketplaceService, Roblox Creator Docs: https://create.roblox.com/docs/reference/engine/classes/MarketplaceService

Back to [the index](_20-patterns-moc.md).

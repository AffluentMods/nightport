--!strict
-- From "what does this player hold?" to "what works now?" and "what is theirs for good?". Pure.
export type Holding = "owned" | "trial" | "subscribed" | "none" | "unknown"
export type Offer = { perks: { string }, bonus: { [string]: number }? }
local Perks = {}

-- What GetPassOwnershipAsync answers, or nil when the call failed.
function Perks.fromPass(answer: { Owned: boolean, Active: boolean }?): Holding
	if not answer then
		return "unknown"
	end
	return if answer.Owned then "owned" elseif answer.Active then "trial" else "none"
end

-- Perks that work now. Ask again when access matters: nothing tells you that a trial is over.
-- before: what worked at the last good answer, so that one failed call doesn't take away what somebody paid for.
function Perks.now(
	offers: { [string]: Offer },
	held: { [string]: Holding },
	before: { [string]: boolean }
): { [string]: boolean }
	local on: { [string]: boolean } = {}
	for id, offer in offers do
		local holding = held[id] or "unknown"
		for _, perk in offer.perks do
			if (holding == "unknown" and before[perk]) or (holding ~= "unknown" and holding ~= "none") then
				on[perk] = true
			end
		end
	end
	return on
end

-- Things to keep, once per account, only for a pass that is really owned. `given` belongs in the saved profile and is
-- changed here: save it together with the items.
function Perks.bonusDue(offers: { [string]: Offer }, held: { [string]: Holding }, given: { [string]: boolean })
	local due: { [string]: number } = {}
	for id, offer in offers do
		if offer.bonus and held[id] == "owned" and not given[id] then
			given[id] = true
			for item, count in offer.bonus do
				due[item] = (due[item] or 0) + count
			end
		end
	end
	return due
end

return Perks

--!strict
-- A trade between two saved profiles that a crash can't split. Two keys can't be written together, so a third key, the
-- decision, says what happened, and each side follows it whenever it is loaded. Pure.
export type Bag = { [string]: number }
export type Hold = { give: Bag, get: Bag }
export type Profile = { items: Bag, holds: { [string]: Hold } }
export type Verdict = "done" | "cancelled"
local TradeLedger = {}

function TradeLedger.covers(items: Bag, wanted: Bag): boolean
	for item, count in wanted do
		-- Whole numbers above 0 only: NaN, 0.5 and -1 all fail here.
		if not (count >= 1 and count < math.huge and count % 1 == 0 and (items[item] or 0) >= count) then
			return false
		end
	end
	return true
end

local function add(items: Bag, more: Bag)
	for item, count in more do
		items[item] = (items[item] or 0) + count
	end
end

-- Step 1, on both sides, then save both: what is given leaves the bag and waits under the trade's id.
function TradeLedger.hold(profile: Profile, id: string, give: Bag, get: Bag): boolean
	if profile.holds[id] or not TradeLedger.covers(profile.items, give) then
		return false
	end
	for item, count in give do
		local left = profile.items[item] - count
		profile.items[item] = if left > 0 then left else nil :: any
	end
	profile.holds[id] = { give = table.clone(give), get = table.clone(get) }
	return true
end

-- Step 2, inside UpdateAsync on the key of the trade: whoever writes first decides, for good.
function TradeLedger.decide(stored: Verdict?, want: Verdict): Verdict
	return stored or want
end

-- Step 3, on each side, now or at the next load. Doing it twice changes nothing.
function TradeLedger.settle(profile: Profile, id: string, verdict: Verdict): boolean
	local hold = profile.holds[id]
	if not hold then
		return false
	end
	add(profile.items, if verdict == "done" then hold.get else hold.give)
	profile.holds[id] = nil
	return true
end

return TradeLedger

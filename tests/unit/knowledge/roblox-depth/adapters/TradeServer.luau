--!strict
-- Both traders are on this server, and `Saves` holds the session lock of each. Server only.
local DataStoreService = game:GetService("DataStoreService")
local HttpService = game:GetService("HttpService")
local TradeLedger = require("../modules/TradeLedger")

type Profile = TradeLedger.Profile
export type Saves = { get: (Player) -> Profile?, save: (Player) -> boolean }
local decisions = DataStoreService:GetDataStore("Trades")
local TradeServer = {}

-- nil: nobody knows yet. The holds stay, and the next load asks again.
local function decide(id: string, want: TradeLedger.Verdict): TradeLedger.Verdict?
	for try = 1, 4 do
		local ok, verdict = pcall(function()
			return decisions:UpdateAsync(id, function(stored: any)
				return TradeLedger.decide(stored, want)
			end)
		end)
		if ok and verdict then
			return verdict
		end
		task.wait(2 ^ try)
	end
	return nil
end

function TradeServer.swap(saves: Saves, a: Player, b: Player, giveA: TradeLedger.Bag, giveB: TradeLedger.Bag): boolean
	local pa, pb = saves.get(a), saves.get(b)
	if a == b or not pa or not pb then
		return false
	end
	local id = HttpService:GenerateGUID(false)
	if not TradeLedger.hold(pa, id, giveA, giveB) then
		return false
	elseif not TradeLedger.hold(pb, id, giveB, giveA) then
		TradeLedger.settle(pa, id, "cancelled")
		return false
	end
	local both = saves.save(a) and saves.save(b)
	local verdict: TradeLedger.Verdict? = decide(id, if both then "done" else "cancelled")
	if verdict then
		TradeLedger.settle(pa, id, verdict)
		TradeLedger.settle(pb, id, verdict)
		saves.save(a)
		saves.save(b)
	end
	return verdict == "done"
end

-- Call it after a profile is loaded, before the player can do anything with it.
function TradeServer.recover(profile: Profile)
	for id in table.clone(profile.holds) do
		local verdict: TradeLedger.Verdict? = decide(id, "cancelled")
		if verdict then
			TradeLedger.settle(profile, id, verdict)
		end
	end
end

return TradeServer

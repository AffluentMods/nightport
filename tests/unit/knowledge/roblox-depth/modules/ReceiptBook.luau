--!strict
-- Receipts inside the saved profile. Nothing here saves: the caller writes the profile and says which version landed.
export type Profile = { data: any, version: number, receipts: { [string]: number } }
export type Answer = "granted" | "again" | "refused" | "full"
local ReceiptBook = {}
-- No receipt is ever forgotten: Roblox may send an old one again, and a forgotten one would pay twice. So the book has
-- an end instead. Selling stops at STOP; what was already under way still fits, up to MAX.
ReceiptBook.MAX = 10_000
ReceiptBook.STOP = 9_000

local function copy(value: any): any
	if type(value) ~= "table" then
		return value
	end
	local out = {}
	for k, v in value do
		out[k] = copy(v)
	end
	return out
end

local function count(profile: Profile): number
	local n = 0
	for _ in profile.receipts do
		n += 1
	end
	return n
end

-- Ask before every offer. False: hide the paid products of this player and tell yourself, there is room to make.
function ReceiptBook.mayOffer(profile: Profile): boolean
	return count(profile) < ReceiptBook.STOP
end

-- grant(data) changes a copy and returns true. If it fails halfway, returns nothing or waits for something, the profile
-- stays as it was: during a wait the same receipt could come in a second time. "full": not granted, answer "not yet".
function ReceiptBook.take(profile: Profile, id: string, grant: ((any) -> boolean?)?): Answer
	if profile.receipts[id] then
		return "again"
	end
	if count(profile) >= ReceiptBook.MAX then
		return "full"
	end
	if not grant then
		return "refused"
	end
	local data = copy(profile.data)
	local thread = coroutine.create(grant)
	local ok, done = coroutine.resume(thread, data)
	if coroutine.status(thread) ~= "dead" then
		coroutine.close(thread)
		return "refused"
	end
	if not ok or done ~= true then
		return "refused"
	end
	profile.data = data
	profile.version += 1
	profile.receipts[id] = profile.version
	return "granted"
end

-- May Roblox be told that this receipt is done? Only when a version that holds it is in the store.
function ReceiptBook.mayAnswer(profile: Profile, id: string, savedVersion: number): boolean
	local version = profile.receipts[id]
	return version ~= nil and version <= savedVersion
end

return ReceiptBook

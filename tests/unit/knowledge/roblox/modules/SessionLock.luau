--!strict
-- One player's save is open on one server at a time. These functions are the inside of UpdateAsync: they look at what
-- is stored now and give what to store, or nil to leave it alone. They wait for nothing and may run twice.
local SessionLock = {}

export type Lock = { id: string, at: number } -- id: one visit of one player, not one server
export type Saved = { data: any, lock: Lock?, saves: number }

-- expire: seconds without a save after which a server counts as crashed. More than two saves have to fit in.
function SessionLock.problems(saveEvery: number, expire: number): string?
	return if expire > 2 * saveEvery then nil else "one late save would give the lock away"
end

-- Joining. "held": another visit is still open, ask again in a few seconds.
function SessionLock.open(stored: any, id: string, now: number, expire: number, fresh: () -> any): (Saved?, string)
	if stored == nil then
		return { data = fresh(), lock = { id = id, at = now }, saves = 0 }, "ok"
	end
	if type(stored) ~= "table" or stored.data == nil or type(stored.saves) ~= "number" then
		return nil, "unreadable" -- never a reason to begin a new save over it
	end
	local lock = stored.lock
	if lock and lock.id ~= id and now - lock.at < expire then
		return nil, "held"
	end
	return { data = stored.data, lock = { id = id, at = now }, saves = stored.saves }, "ok"
end

-- While playing, and with last = true on leaving, which gives the lock back in the same write.
-- "lost": somebody else has the save now. Stop writing and end this visit.
function SessionLock.save(stored: any, id: string, now: number, data: any, last: boolean): (Saved?, string)
	if type(stored) ~= "table" or type(stored.saves) ~= "number" or not stored.lock or stored.lock.id ~= id then
		return nil, "lost"
	end
	return { data = data, lock = if last then nil else { id = id, at = now }, saves = stored.saves + 1 }, "ok"
end

return SessionLock

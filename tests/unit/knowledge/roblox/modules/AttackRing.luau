--!strict
-- Lets a crowd fight one player without standing in one spot or striking all at once: places around the target, and a
-- few turns to attack that go round.
local AttackRing = {}

export type Agent = { id: number, x: number, z: number }
export type Ring = { slots: number, radius: number, held: { [number]: number } } -- slot -> agent
export type Turns = { max: number, seconds: number, till: { [number]: number }, last: { [number]: number } }

function AttackRing.new(slots: number, radius: number): Ring
	return { slots = slots, radius = radius, held = {} }
end

function AttackRing.place(r: Ring, slot: number, tx: number, tz: number): (number, number)
	local a = 2 * math.pi * (slot - 1) / r.slots
	return tx + r.radius * math.cos(a), tz + r.radius * math.sin(a)
end

-- Who goes where. An agent keeps its slot unless another is much nearer, or it would twitch between two.
function AttackRing.assign(r: Ring, agents: { Agent }, tx: number, tz: number): { [number]: number }
	local alive: { [number]: boolean } = {}
	for _, a in agents do
		alive[a.id] = true
	end
	for slot, id in r.held do
		if not alive[id] then
			r.held[slot] = nil
		end
	end
	local pairsOf: { { id: number, slot: number, d: number } } = {}
	for _, a in agents do
		for slot = 1, r.slots do
			local x, z = AttackRing.place(r, slot, tx, tz)
			local d = math.sqrt((x - a.x) ^ 2 + (z - a.z) ^ 2)
			table.insert(pairsOf, { id = a.id, slot = slot, d = if r.held[slot] == a.id then d * 0.6 - 1 else d })
		end
	end
	table.sort(pairsOf, function(a, b)
		if a.d ~= b.d then
			return a.d < b.d
		end
		return if a.id == b.id then a.slot < b.slot else a.id < b.id
	end)
	local held: { [number]: number } = {}
	local out: { [number]: number } = {}
	for _, p in pairsOf do
		if held[p.slot] == nil and out[p.id] == nil then
			held[p.slot], out[p.id] = p.id, p.slot
		end
	end
	r.held = held
	return out -- agent -> slot; whoever has none waits farther out
end

function AttackRing.turns(max: number, seconds: number): Turns
	return { max = max, seconds = seconds, till = {}, last = {} }
end

-- Up to max agents may attack at once. Of those that ask in one tick, the one that waited longest goes first.
function AttackRing.grant(t: Turns, asking: { number }, now: number): { number }
	local busy = 0
	for id, till in t.till do
		if till <= now then
			t.till[id] = nil
		else
			busy += 1
		end
	end
	local order = table.clone(asking)
	table.sort(order, function(a, b)
		local la, lb = t.last[a] or -math.huge, t.last[b] or -math.huge
		return if la == lb then a < b else la < lb
	end)
	local out = {}
	for _, id in order do
		if busy >= t.max then
			break
		end
		if t.till[id] == nil then
			t.till[id], t.last[id] = now + t.seconds, now
			busy += 1
			table.insert(out, id)
		end
	end
	return out
end

-- Dead or gone: its turn is free at once.
function AttackRing.forget(t: Turns, id: number)
	t.till[id], t.last[id] = nil, nil
end

return AttackRing

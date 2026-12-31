--!strict
-- Status effects with one written rule each for a second helping, damage that doesn't depend on the frame rate, and
-- stuns that wear off faster each time, so nobody is held until they are dead.
local Status = {}

export type Kind = {
	seconds: number,
	again: "refresh" | "stack" | "ignore",
	maxStacks: number?,
	every: number?, -- seconds between ticks
	damage: number?, -- for each tick and stack
	stun: boolean?,
}
export type Effect = { kind: string, from: number, till: number, stacks: number, ticks: number }
export type State = { effects: { [string]: Effect }, stuns: number, stunnedLast: number }
export type Tick = { kind: string, at: number, damage: number }

local FORGET = 12 -- seconds without a stun until the next one is a full one again
local SHARE = { 1, 0.5, 0.25 } -- and the fourth does nothing

function Status.new(): State
	return { effects = {}, stuns = 0, stunnedLast = -math.huge }
end

-- Whether it took hold, and for how long. Call step first: ticks due before now belong to the old stacks.
function Status.apply(s: State, kinds: { [string]: Kind }, name: string, now: number): (boolean, number)
	local kind = kinds[name]
	assert(kind, `no status named {name}`)
	local seconds = kind.seconds
	if kind.stun then
		if now - s.stunnedLast >= FORGET then
			s.stuns = 0
		end
		seconds *= SHARE[s.stuns + 1] or 0
		if seconds == 0 then
			return false, 0
		end
	end
	local old = s.effects[name]
	if old and old.till > now then
		if kind.again == "ignore" then
			return false, 0
		end
		-- A second helping never makes it shorter, and the tick it was counting to stays due.
		old.till = math.max(old.till, now + seconds)
		if kind.again == "stack" then
			old.stacks = math.min(old.stacks + 1, kind.maxStacks or math.huge)
		end
	else
		s.effects[name] = { kind = name, from = now, till = now + seconds, stacks = 1, ticks = 0 }
	end
	if kind.stun then
		s.stuns += 1
		s.stunnedLast = now
	end
	return true, seconds
end

-- Every tick that fell due since the last call, in order, and the effects that are over taken away.
function Status.step(s: State, kinds: { [string]: Kind }, now: number): { Tick }
	local out: { Tick } = {}
	for name, e in s.effects do
		local kind = kinds[name]
		local every = kind.every
		if every then
			local due = math.floor((math.min(now, e.till) - e.from) / every + 1e-6)
			for n = e.ticks + 1, due do
				table.insert(out, { kind = name, at = e.from + n * every, damage = (kind.damage or 0) * e.stacks })
			end
			e.ticks = math.max(e.ticks, due)
		end
		if now >= e.till then
			s.effects[name] = nil
		end
	end
	table.sort(out, function(a, b)
		return if a.at == b.at then a.kind < b.kind else a.at < b.at
	end)
	return out
end

function Status.stunned(s: State, kinds: { [string]: Kind }, now: number): boolean
	for name, e in s.effects do
		if kinds[name].stun and e.till > now then
			return true
		end
	end
	return false
end

return Status

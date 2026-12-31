--!strict
-- The named moments of a clip as plain times, for the side that doesn't play it. Each moment is told once for each
-- time the clip passes it, also when one slow step passes several, or the clip starts over in between.
local MarkerClock = {}

export type Marker = { name: string, at: number }
export type Clip = { length: number, looped: boolean, markers: { Marker } }
export type Playing = { clip: Clip, speed: number, time: number, over: boolean }

function MarkerClock.clip(length: number, looped: boolean, markers: { Marker }): Clip
	assert(length > 0, "a clip needs a length")
	local sorted = table.clone(markers)
	table.sort(sorted, function(a, b)
		return if a.at == b.at then a.name < b.name else a.at < b.at
	end)
	for _, m in sorted do
		-- At the very end of a loop is also its start: only one of the two counts.
		assert(m.at >= 0 and (m.at < length or (m.at == length and not looped)), `{m.name} is outside the clip`)
	end
	return { length = length, looped = looped, markers = sorted }
end

function MarkerClock.play(clip: Clip, speed: number): Playing
	assert(speed > 0, "a clip plays forward")
	return { clip = clip, speed = speed, time = 0, over = false }
end

function MarkerClock.stop(p: Playing)
	p.over = true
end

function MarkerClock.step(p: Playing, dt: number): { string }
	local out: { string } = {}
	if p.over or dt <= 0 then
		return out
	end
	local clip = p.clip
	-- The first step also tells a moment at 0.
	local before, after = if p.time == 0 then -1 else p.time, p.time + dt * p.speed
	local lastRound = if clip.looped then math.floor(after / clip.length) else 0
	for round = math.max(0, math.floor(before / clip.length)), math.max(0, lastRound) do
		for _, m in clip.markers do
			local at = round * clip.length + m.at
			if at > before and at <= after then
				table.insert(out, m.name)
			end
		end
	end
	p.time = after
	if not clip.looped and after >= clip.length then
		p.over = true
	end
	return out
end

return MarkerClock

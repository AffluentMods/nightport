--!strict
-- How much of each walk cycle to play, and how fast, for a character moving at some speed. Feet stay planted when a
-- cycle covers in one second what the body covers in one second.
local Gait = {}

export type Cycle = { name: string, speed: number } -- speed: studs a second at which its feet don't slide
export type Blend = { [string]: number }

-- Weights add up to 1, and at most two cycles play at once. cycles: slowest first, idle at 0.
function Gait.blend(cycles: { Cycle }, speed: number): Blend
	local out: Blend = {}
	for _, c in cycles do
		out[c.name] = 0
	end
	local last = cycles[#cycles]
	if speed >= last.speed then
		out[last.name] = 1
		return out
	end
	for i = 1, #cycles - 1 do
		local a, b = cycles[i], cycles[i + 1]
		if speed < b.speed then
			local k = math.clamp((speed - a.speed) / (b.speed - a.speed), 0, 1)
			out[a.name], out[b.name] = 1 - k, k
			return out
		end
	end
	return out
end

-- One rate for all cycles that play, so their steps stay together. Outside [0.75, 1.4] a cycle looks wrong.
function Gait.rate(cycles: { Cycle }, blend: Blend, speed: number): (number, boolean)
	local natural = 0
	for _, c in cycles do
		natural += c.speed * (blend[c.name] or 0)
	end
	if natural <= 0 then
		return 1, true
	end
	local rate = speed / natural
	return math.clamp(rate, 0.75, 1.4), rate >= 0.75 and rate <= 1.4
end

-- Studs a foot slides each second: what is left when the rate had to be held back.
function Gait.slide(cycles: { Cycle }, blend: Blend, speed: number): number
	local rate = Gait.rate(cycles, blend, speed)
	local natural = 0
	for _, c in cycles do
		natural += c.speed * (blend[c.name] or 0)
	end
	return math.abs(speed - natural * rate)
end

return Gait

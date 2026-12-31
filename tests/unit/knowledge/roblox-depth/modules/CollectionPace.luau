--!strict
-- How long a collection takes, worked out instead of hoped for. chances: one per item, 0 to 1 a roll; the sum may be
-- below 1 when a roll can give something else.
local CollectionPace = {}

-- Rolls after which this share of the players has the item. Half of them: share 0.5.
function CollectionPace.rollsFor(chance: number, share: number): number
	return math.ceil(math.log(1 - share) / math.log(1 - chance) - 1e-9)
end

-- Players in a hundred who still don't have it after so many rolls.
function CollectionPace.without(chance: number, rolls: number): number
	return 100 * (1 - chance) ^ rolls
end

-- The average number of rolls until every item was there once: the integral of 1 - (1-e^(-p1 t))(1-e^(-p2 t))...
function CollectionPace.all(chances: { number }): number
	local rarest = math.huge
	for _, p in chances do
		rarest = math.min(rarest, p)
	end
	local step, sum, t = 0.01 / rarest, 0, 0
	repeat
		local have = 1
		for _, p in chances do
			have *= 1 - math.exp(-p * (t + step / 2))
		end
		sum += (1 - have) * step
		t += step
	until 1 - have < 1e-9
	return sum
end

-- How many different items somebody has after so many rolls, on average. The curve players feel.
function CollectionPace.have(chances: { number }, rolls: number): number
	local n = 0
	for _, p in chances do
		n += 1 - (1 - p) ^ rolls
	end
	return n
end

return CollectionPace

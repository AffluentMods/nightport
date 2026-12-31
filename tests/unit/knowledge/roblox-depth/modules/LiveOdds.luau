--!strict
-- One list of odds for the sign, the server's roll and the test. Pure: the roll comes in as a number.
export type Row = { item: string, weight: number, rare: boolean?, once: boolean? }
export type Player = { owned: { [string]: boolean }, luck: number, misses: number }
export type Chance = { item: string, chance: number }
local LiveOdds = {}
local LEAST = 1e-12 -- a smaller chance would stand on the sign as 0%

local function real(n: number): boolean
	return n > 0 and n < math.huge -- false for NaN too
end

local function check(odds: { Chance })
	for _, c in odds do
		assert(c.chance >= LEAST and c.chance <= 1, `{c.item} has no chance that can be shown: {c.chance}`)
	end
end

-- What THIS player's next roll can give. luck multiplies the weight of rare rows; after pityAt - 1 rolls without a rare
-- one, only rare rows are left; a row with `once` goes when it is owned. Empty: there is nothing left to sell.
-- An error means that these numbers give no honest odds: no sign, no sale and no roll.
function LiveOdds.of(rows: { Row }, player: Player, pityAt: number?): { Chance }
	assert(real(player.luck), `luck is a number above 0, not {player.luck}`)
	assert(player.misses >= 0 and player.misses < math.huge, `misses is 0 or more, not {player.misses}`)
	assert(pityAt == nil or (pityAt >= 1 and pityAt < math.huge), `pity starts at roll 1 or later, not {pityAt}`)
	local left: { Row }, rares = {}, 0
	for _, row in rows do
		assert(real(row.weight), `{row.item} needs a weight above 0`)
		if not (row.once and player.owned[row.item]) then
			table.insert(left, row)
			rares += if row.rare then 1 else 0
		end
	end
	local pity = pityAt ~= nil and rares > 0 and player.misses >= pityAt - 1
	local out: { Chance }, total = {}, 0
	for _, row in left do
		if row.rare or not pity then
			local weight = row.weight * (if row.rare then player.luck else 1)
			assert(real(weight), `{row.item} has no usable weight with luck {player.luck}`)
			total += weight
			table.insert(out, { item = row.item, chance = weight })
		end
	end
	assert(total < math.huge, "the weights are too large to add up")
	for _, c in out do
		c.chance /= total
	end
	check(out)
	return out
end

-- roll: 0 up to, not including, 1.
function LiveOdds.pick(odds: { Chance }, roll: number): string
	check(odds)
	assert(roll >= 0 and roll <= 1, `a roll is from 0 to 1, not {roll}`)
	local all = 0
	for _, c in odds do
		all += c.chance
	end
	assert(math.abs(all - 1) < 1e-9, `the chances add up to {all}, not to 1`)
	local sum = 0
	for _, c in odds do
		sum += c.chance
		if roll < sum then
			return c.item
		end
	end
	return odds[#odds].item -- the last crumb of rounding
end

-- Percent as text: four places after the first digit that isn't zero. The second value: do the shown numbers miss 100?
function LiveOdds.show(odds: { Chance }): ({ string }, boolean)
	check(odds)
	local out, sum = {}, 0
	for _, c in odds do
		local percent = c.chance * 100
		local places = math.clamp(4 - math.floor(math.log10(percent)), 4, 14)
		local shown = string.format(`%.{places}f`, percent)
		sum += tonumber(shown) :: number
		table.insert(out, `{(string.gsub(string.gsub(shown, "0+$", ""), "%.$", ""))}%`)
	end
	return out, math.abs(sum - 100) > 1e-9
end

-- The same text for the same odds: send it with the offer, and refuse a purchase whose text is not the current one.
function LiveOdds.stamp(odds: { Chance }): string
	check(odds)
	local parts = {}
	for _, c in odds do
		table.insert(parts, `{c.item}={string.format("%.12g", c.chance)}`)
	end
	return table.concat(parts, ";")
end

return LiveOdds

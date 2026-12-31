--!strict
-- Makes each round a different one on purpose: draws a few twists that fit together, add up to the wanted difficulty,
-- and weren't there the last rounds. The seed is shown, so a good round can be played again.
local RunDeck = {}

export type Card = { id: string, weight: number, against: { string }?, changes: string }
export type Pick = (number, number) -> number
export type Run = { cards: { string }, difficulty: number }

local function clashes(a: Card, b: Card): boolean
	-- Two cards that change the same thing hide each other.
	return a.changes == b.changes
		or (a.against ~= nil and table.find(a.against, b.id) ~= nil)
		or (b.against ~= nil and table.find(b.against, a.id) ~= nil)
end

-- recent: the runs before, newest first. Their cards are left out while there is enough else.
function RunDeck.draw(cards: { Card }, count: number, target: number, recent: { Run }, pick: Pick): Run
	local tired: { [string]: number } = {}
	for age = math.min(2, #recent), 1, -1 do
		for _, id in recent[age].cards do
			tired[id] = 3 - age
		end
	end
	local best: Run = { cards = {}, difficulty = 0 }
	local bestMiss = math.huge
	-- A few dozen shuffles and the best of them: simple, bounded, and the same for the same seed.
	for _ = 1, 40 do
		local order = table.clone(cards)
		for i = #order, 2, -1 do
			local j = pick(1, i)
			order[i], order[j] = order[j], order[i]
		end
		local chosen: { Card } = {}
		local sum, tiredness = 0, 0
		for _, card in order do
			local fits = #chosen < count
			for _, c in chosen do
				fits = fits and not clashes(card, c)
			end
			if fits then
				table.insert(chosen, card)
				sum += card.weight
				tiredness += tired[card.id] or 0
			end
		end
		local miss = math.abs(sum - target) + tiredness + 100 * (count - #chosen)
		if miss < bestMiss then
			local ids = {}
			for _, c in chosen do
				table.insert(ids, c.id)
			end
			table.sort(ids)
			best, bestMiss = { cards = ids, difficulty = sum }, miss
		end
	end
	return best
end

return RunDeck

--!strict
-- The buttons of a tycoon as a list, played by somebody who always buys the next one as soon as it can be paid.
export type Button = { name: string, price: number, adds: number } -- adds: coins a second from now on
export type Wait = { name: string, at: number, wait: number, rate: number }
local TycoonPlan = {}

function TycoonPlan.play(buttons: { Button }, start: number, share: number): { Wait }
	-- share: the part of the income that is really picked up, 1 is all of it.
	local out: { Wait }, coins, rate, at = {}, start, 0, 0
	for _, b in buttons do
		local wait = 0
		if coins < b.price then
			assert(rate > 0, `{b.name} can't be paid: no income and {coins} coins`)
			wait = (b.price - coins) / (rate * share)
		end
		at += wait
		coins += wait * rate * share - b.price
		rate += b.adds
		table.insert(out, { name = b.name, at = at, wait = wait, rate = rate })
	end
	return out
end

-- Where players leave: a wait longer than `most`, or longer than `jump` times the one before (once that is over 5 s).
function TycoonPlan.cliffs(waits: { Wait }, most: number, jump: number): { string }
	local out = {}
	for i, w in waits do
		local before = if i > 1 then math.max(waits[i - 1].wait, 5) else math.huge
		if w.wait > most then
			table.insert(out, `{w.name}: {math.round(w.wait)} s to wait`)
		elseif w.wait > before * jump then
			table.insert(out, `{w.name}: {math.round(w.wait)} s after {math.round(waits[i - 1].wait)} s`)
		end
	end
	return out
end

-- Coins for the time away. Both times come from the server's clock and the save, never from the player's device.
function TycoonPlan.away(rate: number, left: number, now: number, capSeconds: number, part: number): number
	return math.floor(rate * math.clamp(now - left, 0, capSeconds) * part)
end

return TycoonPlan

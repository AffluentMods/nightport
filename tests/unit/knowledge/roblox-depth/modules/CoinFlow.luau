--!strict
-- Plays the economy of one kind of player for some days, from a table of numbers. No chance: averages in, averages out.
export type Source = { name: string, perHour: number?, perDay: number? }
export type Plan = {
	sources: { Source },
	ladder: { base: number, growth: number, steps: number, income: number }, -- step n costs base * growth ^ (n - 1)
	upkeep: number, -- share of the day's earnings that small, repeated costs take, 0 to 1
}
export type Kind = { hours: number, every: number, gift: number } -- hours on a day played, plays each nth day, start coins
export type Day = { day: number, earned: number, spent: number, wallet: number, step: number, idle: number }
local CoinFlow = {}

-- Each bought step multiplies what an hour gives by 1 + income (0.1 is 10 percent).
function CoinFlow.run(plan: Plan, kind: Kind, days: number): { Day }
	local out: { Day }, wallet, step, idle = {}, kind.gift, 0, 0
	for day = 1, days do
		local earned, spent = 0, 0
		if (day - 1) % kind.every == 0 then
			local before = step
			for _, s in plan.sources do
				earned += (s.perHour or 0) * kind.hours * (1 + plan.ladder.income) ^ step + (s.perDay or 0)
			end
			spent = earned * plan.upkeep
			wallet += earned - spent
			while step < plan.ladder.steps do
				local price = plan.ladder.base * plan.ladder.growth ^ step
				if wallet < price then
					break
				end
				wallet -= price
				spent += price
				step += 1
			end
			idle = if step == before then idle + 1 else 0
		end
		table.insert(out, { day = day, earned = earned, spent = spent, wallet = wallet, step = step, idle = idle })
	end
	return out
end

-- What to look at first: the first day with nothing left to buy, the longest run of days played without a purchase,
-- and the wallet at the end measured in days of earning.
function CoinFlow.read(days: { Day }, steps: number): { emptyOn: number?, longestIdle: number, hoard: number }
	local emptyOn: number?, longest, last = nil, 0, 0
	for _, d in days do
		if d.step >= steps and not emptyOn then
			emptyOn = d.day
		end
		longest = math.max(longest, d.idle)
		last = if d.earned > 0 then d.earned else last
	end
	return { emptyOn = emptyOn, longestIdle = longest, hoard = if last > 0 then days[#days].wallet / last else 0 }
end

return CoinFlow

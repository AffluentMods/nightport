--!strict
-- Votes from 1 to 5 stars, made fair: a strict voter counts as much as a generous one. Pure.
export type Vote = { from: string, to: string, stars: number }
export type Score = { id: string, score: number, votes: number }
local FairVote = {}

-- Who sees whom, and when: each voter starts one place further on, so nobody is always first or always last.
function FairVote.order(ids: { string }, voter: number): { string }
	local out = {}
	for i = 1, #ids - 1 do
		table.insert(out, ids[(voter - 1 + i) % #ids + 1])
	end
	return out
end

-- Everyone's stars are measured from that voter's own average. Few votes pull a score toward the middle: `trust` is how
-- many average votes everybody starts with. Votes for oneself, second votes and odd numbers don't count, and neither
-- does a voter who gave everybody the same: that says nothing about anybody.
function FairVote.rank(ids: { string }, votes: { Vote }, trust: number): { Score }
	local here: { [string]: boolean } = {}
	for _, id in ids do
		here[id] = true
	end
	local good: { Vote }, seen: { [string]: boolean } = {}, {}
	local sum: { [string]: number }, count: { [string]: number } = {}, {}
	for _, v in votes do
		local key = `{v.from}>{v.to}`
		if here[v.to] and v.from ~= v.to and not seen[key] and v.stars % 1 == 0 and v.stars >= 1 and v.stars <= 5 then
			seen[key] = true
			table.insert(good, v)
			sum[v.from] = (sum[v.from] or 0) + v.stars
			count[v.from] = (count[v.from] or 0) + 1
		end
	end
	local varied: { [string]: boolean } = {}
	for _, v in good do
		varied[v.from] = varied[v.from] or v.stars ~= sum[v.from] / count[v.from]
	end
	local out: { Score }, place: { [string]: Score } = {}, {}
	for _, id in ids do
		local s = { id = id, score = 0, votes = 0 }
		place[id] = s
		table.insert(out, s)
	end
	for _, v in good do
		if varied[v.from] then
			local s = place[v.to]
			s.score += v.stars - sum[v.from] / count[v.from]
			s.votes += 1
		end
	end
	for _, s in out do
		s.score /= s.votes + trust
	end
	table.sort(out, function(a, b)
		if a.score ~= b.score then
			return a.score > b.score
		end
		return if a.votes ~= b.votes then a.votes > b.votes else a.id < b.id
	end)
	return out
end

return FairVote

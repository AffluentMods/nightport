--!strict
-- Decides which sounds play when many want to: a few of each kind at once, the important ones first, and never the same
-- take twice in a row. Says what to play and how loud; the game wires it to its AudioPlayers.
local VoicePool = {}

export type Kind = { takes: number, max: number, rank: number, seconds: number, gap: number }
export type Voice = { id: number, kind: string, till: number }
export type State =
	{ max: number, voices: { Voice }, take: { [string]: number }, at: { [string]: number }, ids: number }
export type Play = { id: number, take: number, pitch: number, volume: number, cut: number? } -- cut: a voice to stop

function VoicePool.new(max: number): State
	return { max = max, voices = {}, take = {}, at = {}, ids = 0 }
end

-- nil: leave it out, nobody will miss it. pick(a, b) gives a whole number from a to b.
function VoicePool.ask(
	s: State,
	kinds: { [string]: Kind },
	name: string,
	now: number,
	pick: (number, number) -> number
): Play?
	local kind = kinds[name]
	if now - (s.at[name] or -math.huge) < kind.gap then
		return nil
	end
	local playing: { Voice } = {}
	local same, weakest = 0, 1
	for _, v in s.voices do
		if v.till > now then
			table.insert(playing, v)
			same += if v.kind == name then 1 else 0
			-- Of equals the oldest goes: it is nearest to its end.
			if kinds[v.kind].rank < kinds[playing[weakest].kind].rank then
				weakest = #playing
			end
		end
	end
	s.voices = playing
	if same >= kind.max then
		return nil
	end
	local cut: number? = nil
	if #playing >= s.max then
		if kinds[playing[weakest].kind].rank >= kind.rank then
			return nil
		end
		cut = playing[weakest].id
		table.remove(playing, weakest)
	end
	local take = pick(1, kind.takes)
	if kind.takes > 1 and take == s.take[name] then
		take = take % kind.takes + 1
	end
	s.ids += 1
	s.take[name], s.at[name] = take, now
	table.insert(playing, { id = s.ids, kind = name, till = now + kind.seconds })
	-- Each further one of a kind is softer, so ten coins are not ten times one coin.
	return { id = s.ids, take = take, pitch = pick(94, 106) / 100, volume = 1 / math.sqrt(same + 1), cut = cut }
end

return VoicePool

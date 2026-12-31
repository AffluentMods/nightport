--!strict
-- When to offer a rewarded video, and whether a receipt from one may be granted. Pure: seconds come in.
export type Rules = { gap: number, perDay: number, firstAfter: number }
export type Seen = { day: number, count: number, last: number } -- keep in the saved profile
export type Moment = { now: number, played: number, safe: boolean, allowed: boolean, ready: boolean }
local AdOffer = {}

local function today(seen: Seen, now: number): Seen
	local day = math.floor(now / 86400)
	return if seen.day == day then seen else { day = day, count = 0, last = seen.last }
end

-- allowed: AreAdsAllowed from the policy. ready: the client just heard that an ad is available. safe: nothing can hurt
-- the character while the screen is covered. The word says why not, for your own log.
function AdOffer.may(rules: Rules, seen: Seen, m: Moment): (boolean, string)
	local s = today(seen, m.now)
	if not m.allowed then
		return false, "policy"
	elseif not m.safe then
		return false, "not safe"
	elseif m.played < rules.firstAfter then
		return false, "too early"
	elseif s.count >= rules.perDay then
		return false, "enough today"
	elseif m.now - s.last < rules.gap then
		return false, "too soon"
	end
	return m.ready, if m.ready then "ok" else "no ad"
end

-- Call it from the receipt, never from the result of the show call.
function AdOffer.watched(seen: Seen, now: number): Seen
	local s = today(seen, now)
	return { day = s.day, count = s.count + 1, last = now }
end

-- Share of the players who could that did, and how often each of them did.
function AdOffer.read(eligible: number, viewers: number, views: number): (number, number)
	return if eligible > 0 then viewers / eligible else 0, if viewers > 0 then views / viewers else 0
end

return AdOffer

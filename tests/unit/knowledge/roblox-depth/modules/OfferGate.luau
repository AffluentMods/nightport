--!strict
-- What one player may be offered. nil for a policy or a price level means "we don't know", and that is a no.
export type Policy = {
	ArePaidRandomItemsRestricted: boolean?,
	IsPaidItemTradingAllowed: boolean?,
	AreAdsAllowed: boolean?,
}
export type Offer = {
	random: boolean, -- chance decides what comes out, or how well or how long it works
	odds: boolean, -- it changes another random offer: luck, pity, a better egg
	robux: boolean, -- paid with Robux
	currency: string?, -- or with this currency
	fixed: { item: string, price: number }?, -- the same thing for sale without chance
}
local OfferGate = {}

-- sold: currencies that Robux can buy, directly or through a pass that doubles them.
function OfferGate.isPaidRandom(offer: Offer, sold: { [string]: boolean }): boolean
	local paid = offer.robux or (offer.currency ~= nil and sold[offer.currency] == true)
	return paid and (offer.random or offer.odds)
end

function OfferGate.treat(offer: Offer, sold: { [string]: boolean }, policy: Policy?): "sell" | "fixed" | "hide"
	if not OfferGate.isPaidRandom(offer, sold) then
		return "sell"
	end
	if policy and policy.ArePaidRandomItemsRestricted == false then
		return "sell"
	end
	return if offer.fixed then "fixed" else "hide"
end

-- The fair price for the same item without chance: 10 Robux at 5 percent is 200.
function OfferGate.fixedPrice(rollPrice: number, chance: number): number
	assert(chance > 0 and chance <= 1, "chance is above 0 and at most 1")
	return math.ceil(rollPrice / chance - 1e-9)
end

export type Side = { policy: Policy?, level: number? }
-- An item that was paid for, or came out of a paid roll. maxGap: how far price levels (1 to 1000) may be apart.
function OfferGate.mayMove(kind: "gift" | "trade", from: Side, to: Side, maxGap: number): (boolean, string)
	for _, side in { from, to } do
		if not side.policy or side.policy.IsPaidItemTradingAllowed ~= true then
			return false, "policy"
		end
	end
	if not from.level or not to.level then
		return false, "price level unknown"
	end
	local gap = to.level - from.level
	if kind == "trade" then
		gap = math.abs(gap) -- a gift may go to somebody who pays less, a trade goes both ways
	end
	return gap <= maxGap, if gap <= maxGap then "ok" else "price levels too far apart"
end

return OfferGate

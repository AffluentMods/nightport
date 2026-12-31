--!strict
local AdOffer = require("../modules/AdOffer")
local CoinFlow = require("../modules/CoinFlow")
local LiveOdds = require("../modules/LiveOdds")
local OfferGate = require("../modules/OfferGate")
local Perks = require("../modules/Perks")
local ReceiptBook = require("../modules/ReceiptBook")
local TradeLedger = require("../modules/TradeLedger")
local lib = require("./lib")

local function fresh(): ReceiptBook.Profile
	return { data = { coins = 0, bag = {} }, version = 0, receipts = {} }
end
local function coins(data: any): boolean?
	data.coins += 500
	return true
end

lib.test("a receipt sent twice grants once", function()
	local p = fresh()
	lib.same(ReceiptBook.take(p, "a", coins), "granted")
	lib.same(ReceiptBook.take(p, "a", coins), "again")
	lib.same(p.data.coins, 500)
	lib.same(ReceiptBook.take(p, "b", coins), "granted")
	lib.same(p.data.coins, 1000)
end)

lib.test("the answer waits for the save that holds the receipt", function()
	local p = fresh()
	lib.same(ReceiptBook.mayAnswer(p, "a", 99), false, "never seen")
	ReceiptBook.take(p, "a", coins)
	lib.same(ReceiptBook.mayAnswer(p, "a", 0), false, "not saved")
	lib.same(ReceiptBook.mayAnswer(p, "a", 1), true, "saved")
end)

lib.test("a grant that fails halfway, says nothing or doesn't exist leaves no trace", function()
	local p = fresh()
	local function halfway(data: any): boolean?
		data.coins += 500
		table.insert(data.bag, "sword")
		error("no room")
	end
	local function silent(data: any): boolean?
		data.coins += 500
		return nil
	end
	lib.same(ReceiptBook.take(p, "a", halfway), "refused")
	lib.same(ReceiptBook.take(p, "a", silent), "refused")
	lib.same(ReceiptBook.take(p, "a", nil), "refused")
	lib.same(p.data.coins, 0)
	lib.same(#p.data.bag, 0)
	lib.same(p.version, 0)
	lib.same(ReceiptBook.take(p, "a", coins), "granted", "and it can still be granted later")
end)

lib.test("a grant that waits is refused, so the same receipt can't come in meanwhile", function()
	local p, twice = fresh(), nil :: ReceiptBook.Answer?
	local function waits(data: any): boolean?
		data.coins += 500
		coroutine.yield()
		return true
	end
	lib.same(ReceiptBook.take(p, "a", waits), "refused")
	lib.same(p.data.coins, 0)
	lib.same(p.receipts.a, nil)
	-- Also when the handler itself runs in a thread, as it does in Roblox: nothing is left hanging.
	local handler = coroutine.create(function()
		twice = ReceiptBook.take(p, "a", waits)
	end)
	coroutine.resume(handler)
	lib.same(coroutine.status(handler), "dead")
	lib.same(twice, "refused")
	lib.same(ReceiptBook.take(p, "a", coins), "granted")
	lib.same(p.data.coins, 500)
end)

local function clone(p: ReceiptBook.Profile): ReceiptBook.Profile
	return { data = { coins = p.data.coins, bag = {} }, version = p.version, receipts = table.clone(p.receipts) }
end

local function filled(count: number): ReceiptBook.Profile
	local p = fresh()
	for i = 1, count do
		p.receipts[`r{i}`] = i
	end
	p.version = count
	p.data.coins = count * 500
	return p
end

lib.test("after 301 purchases the first receipt is still known", function()
	local p = fresh()
	for i = 1, 301 do
		lib.same(ReceiptBook.take(p, `r{i}`, coins), "granted")
	end
	lib.same(p.data.coins, 150_500)
	for i = 1, 301 do
		lib.same(ReceiptBook.take(p, `r{i}`, coins), "again", `r{i}`)
	end
	lib.same(p.data.coins, 150_500)
	lib.same(p.version, 301)
end)

lib.test("the answer gets lost, the server goes, and the receipt comes back after 400 others", function()
	local p = fresh()
	lib.same(ReceiptBook.take(p, "late", coins), "granted")
	local stored = clone(p)
	lib.same(ReceiptBook.mayAnswer(p, "late", stored.version), true, "answered, but Roblox never heard it")
	for i = 1, 400 do
		p = clone(stored) -- a new server each time
		lib.same(ReceiptBook.take(p, `r{i}`, coins), "granted")
		stored = clone(p)
	end
	p = clone(stored)
	lib.same(ReceiptBook.take(p, "late", coins), "again")
	lib.same(p.data.coins, 401 * 500)
	lib.same(ReceiptBook.mayAnswer(p, "late", stored.version), true, "and now it can be closed")
end)

lib.test("a full book grants nothing new, knows everything old, and goes on when there is room", function()
	local p = filled(ReceiptBook.MAX - 1)
	lib.same(ReceiptBook.take(p, "last", coins), "granted", "one place is left")
	local coinsThen, versionThen, ran = p.data.coins, p.version, 0
	local function counted(data: any): boolean?
		ran += 1
		return coins(data)
	end
	local stored = p
	for _ = 1, 2 do
		p = clone(stored) -- the same before and after a reload
		lib.same(ReceiptBook.take(p, "new", counted), "full")
		lib.same(ReceiptBook.mayAnswer(p, "new", p.version), false, "it stays open at Roblox")
		for _, id in { "r1", "r5000", "last" } do
			lib.same(ReceiptBook.take(p, id, counted), "again", id)
			lib.same(ReceiptBook.mayAnswer(p, id, p.version), true, id)
		end
		lib.same(p.data.coins, coinsThen)
		lib.same(p.version, versionThen)
		lib.same(p.receipts.new, nil)
	end
	lib.same(ran, 0, "the grant was never started")
	-- A book that is over the end, because MAX was lowered, behaves the same.
	p = filled(ReceiptBook.MAX + 5)
	lib.same(ReceiptBook.take(p, "new", counted), "full")
	lib.same(ReceiptBook.take(p, "r1", counted), "again")
	lib.same(p.data.coins, (ReceiptBook.MAX + 5) * 500)
	-- The end was moved in a release: the purchase that waited arrives, once.
	local before = ReceiptBook.MAX
	ReceiptBook.MAX = before + 10
	lib.same(ReceiptBook.take(p, "new", coins), "granted")
	lib.same(ReceiptBook.take(p, "new", coins), "again")
	ReceiptBook.MAX = before
	lib.same(p.data.coins, (before + 6) * 500)
end)

lib.test("selling stops before the book is full, and a full book fits into one key", function()
	assert(ReceiptBook.STOP < ReceiptBook.MAX, "there must be room for what is under way")
	lib.same(ReceiptBook.mayOffer(fresh()), true)
	lib.same(ReceiptBook.mayOffer(filled(ReceiptBook.STOP - 1)), true)
	local p = filled(ReceiptBook.STOP)
	lib.same(ReceiptBook.mayOffer(p), false)
	lib.same(ReceiptBook.take(p, "bought before that", coins), "granted")
	lib.same(ReceiptBook.mayOffer(filled(ReceiptBook.MAX)), false)
	-- As JSON: "id":version, with an id of 64 characters.
	local size = 0
	for i = 1, ReceiptBook.MAX do
		size += 64 + 2 + 1 + #tostring(i) + 1
	end
	assert(size < 800_000 and size < 4_194_304 / 5, `{size} characters`)
end)

lib.test("10,000 deliveries with failed saves and crashes: paid once each, none lost, none doubled", function()
	local pick = lib.pick(7)
	local stored, live, lost = fresh(), nil :: ReceiptBook.Profile?, 0
	local open: { [string]: boolean }, paid = {}, 0
	for i = 1, 10_000 do
		local p = live or clone(stored)
		live = p
		if pick(1, 3) == 1 and i < 9_000 then
			paid += 1
			open[`p{paid}`] = true
		end
		for id in table.clone(open) do
			ReceiptBook.take(p, id, coins)
			local saved = -1
			if pick(1, 4) > 1 then
				stored = clone(p)
				saved = p.version
			end
			if ReceiptBook.mayAnswer(p, id, saved) and pick(1, 5) > 1 then
				open[id] = nil -- one answer in five is not recorded: Roblox sends it again
			end
			if pick(1, 6) == 1 then
				lost += 1
				live = nil -- the server is gone, and with it all that wasn't saved
				break
			end
		end
	end
	lib.same(next(open), nil, "every receipt was answered")
	lib.same(stored.data.coins, paid * 500)
	assert(paid > 2500 and lost > 500, `too tame: {paid} paid, {lost} crashes`)
end)

local EGG: { LiveOdds.Row } = {
	{ item = "Cat", weight = 70 },
	{ item = "Fox", weight = 25 },
	{ item = "Dragon", weight = 4, rare = true },
	{ item = "Crown", weight = 1, rare = true, once = true },
}
local function chance(odds: { LiveOdds.Chance }, item: string): number
	for _, c in odds do
		if c.item == item then
			return c.chance
		end
	end
	return 0
end

lib.test("odds follow luck, pity and what is owned already, and always add up to 1", function()
	local new = LiveOdds.of(EGG, { owned = {}, luck = 1, misses = 0 }, 50)
	lib.near(chance(new, "Dragon"), 0.04, 1e-12)
	local lucky = LiveOdds.of(EGG, { owned = {}, luck = 2, misses = 0 }, 50)
	lib.near(chance(lucky, "Dragon"), 8 / 105, 1e-12, "twice the weight is less than twice the chance")
	local owner = LiveOdds.of(EGG, { owned = { Crown = true }, luck = 1, misses = 0 }, 50)
	lib.near(chance(owner, "Crown"), 0, 0)
	lib.near(chance(owner, "Dragon"), 4 / 99, 1e-12)
	lib.near(chance(LiveOdds.of(EGG, { owned = {}, luck = 1, misses = 48 }, 50), "Cat"), 0.7, 1e-12)
	local pity = LiveOdds.of(EGG, { owned = {}, luck = 1, misses = 49 }, 50)
	lib.same(chance(pity, "Cat"), 0)
	lib.near(chance(pity, "Dragon"), 0.8, 1e-12)
	for _, odds in { new, lucky, owner, pity } do
		local sum = 0
		for _, c in odds do
			sum += c.chance
		end
		lib.near(sum, 1, 1e-12)
	end
end)

lib.test("nothing left to win is an empty list, and pity without a rare row left changes nothing", function()
	local one: { LiveOdds.Row } = { { item = "Crown", weight = 1, rare = true, once = true } }
	lib.same(#LiveOdds.of(one, { owned = { Crown = true }, luck = 1, misses = 0 }), 0)
	local two: { LiveOdds.Row } = { one[1], { item = "Cat", weight = 1 } }
	lib.same(chance(LiveOdds.of(two, { owned = { Crown = true }, luck = 1, misses = 99 }, 10), "Cat"), 1)
	lib.same(pcall(LiveOdds.of, { { item = "Cat", weight = 0 } }, { owned = {}, luck = 1, misses = 0 }), false)
end)

lib.test("numbers that give no honest odds are refused before a sign, a sale or a roll", function()
	local nan, inf = 0 / 0, math.huge
	local function player(luck: number, misses: number?): LiveOdds.Player
		return { owned = {}, luck = luck, misses = misses or 0 }
	end
	local function refused(what: string, rows: { LiveOdds.Row }, who: LiveOdds.Player, pityAt: number?)
		lib.same(pcall(LiveOdds.of, rows, who, pityAt), false, what)
	end
	-- The case that was found: no chance on the sign, and the roll gave the rare item all the same.
	local only: { LiveOdds.Row } = { { item = "rare", weight = 1, rare = true } }
	refused("luck 0 under pity", only, player(0, 9), 10)
	for _, luck in { 0, -0, -1, nan, inf, -inf } do
		refused(`luck {luck}`, EGG, player(luck))
		refused(`luck {luck} at pity`, EGG, player(luck, 49), 50)
		refused(`luck {luck} with nothing rare`, { { item = "Cat", weight = 1 } }, player(luck))
	end
	for _, weight in { 0, -0, -1, nan, inf, -inf } do
		refused(`weight {weight}`, { { item = "Cat", weight = 1 }, { item = "Fox", weight = weight } }, player(1))
		refused(`rare weight {weight}`, { { item = "Fox", weight = weight, rare = true } }, player(1, 9), 10)
	end
	local huge: { LiveOdds.Row } = { { item = "a", weight = 1e308 }, { item = "b", weight = 1e308 } }
	refused("a sum that is too large", huge, player(1))
	refused("luck that makes one weight endless", { { item = "a", weight = 1e308, rare = true } }, player(10))
	refused("luck that makes one weight nothing", { { item = "a", weight = 1e-300, rare = true } }, player(1e-300))
	refused(
		"a chance the sign would call 0%",
		{ { item = "a", weight = 1 }, { item = "b", weight = 1e-13 } },
		player(1)
	)
	for _, misses in { -1, nan, inf } do
		refused(`misses {misses}`, EGG, player(1, misses), 50)
	end
	for _, at in { 0, -1, nan, inf } do
		refused(`pity at {at}`, EGG, player(1), at)
	end
end)

lib.test("odd numbers that are fine stay fine", function()
	local function rare(weight: number, luck: number): { LiveOdds.Chance }
		local rows: { LiveOdds.Row } =
			{ { item = "Cat", weight = weight }, { item = "Gem", weight = weight, rare = true } }
		return LiveOdds.of(rows, { owned = {}, luck = luck, misses = 0 }, 1000)
	end
	lib.near(chance(rare(1, 0.5), "Gem"), 1 / 3, 1e-12, "bad luck")
	lib.near(chance(rare(1e307, 2), "Gem"), 2 / 3, 1e-12, "large weights")
	lib.near(chance(rare(1e-300, 1), "Gem"), 0.5, 1e-12, "small weights")
	lib.near(chance(rare(1, 1e6), "Gem"), 1e6 / (1e6 + 1), 1e-12, "a lot of luck")
	local one: { LiveOdds.Row } = { { item = "rare", weight = 1, rare = true } }
	local sure = LiveOdds.of(one, { owned = {}, luck = 1, misses = 9 }, 10)
	lib.same(sure[1].chance, 1)
	lib.same(chance(LiveOdds.of(EGG, { owned = {}, luck = 1, misses = 0 }, 1), "Cat"), 0, "pity from the first roll")
	lib.same(LiveOdds.pick(sure, 0.3), "rare")
	lib.same(LiveOdds.show(sure)[1], "100%")
	local least = LiveOdds.of(
		{ { item = "a", weight = 1 }, { item = "b", weight = 2e-12 } },
		{ owned = {}, luck = 1, misses = 0 }
	)
	assert(LiveOdds.show(least)[2] ~= "0%", "the smallest chance can still be read")
end)

lib.test("a broken list is never rolled, shown or stamped", function()
	local function row(value: number): { LiveOdds.Chance }
		return { { item = "rare", chance = value } }
	end
	for _, value in { 0 / 0, 0, -1, 1.1, math.huge, 1e-13 } do
		lib.same(pcall(LiveOdds.pick, row(value), 0.3), false, `pick {value}`)
		lib.same(pcall(LiveOdds.show, row(value)), false, `show {value}`)
		lib.same(pcall(LiveOdds.stamp, row(value)), false, `stamp {value}`)
	end
	lib.same(pcall(LiveOdds.pick, row(0.5), 0.3), false, "half of the chances are missing")
	lib.same(pcall(LiveOdds.pick, {}, 0.3), false, "nothing to win")
	for _, roll in { 0 / 0, -0.1, 1.1, math.huge } do
		lib.same(pcall(LiveOdds.pick, row(1), roll), false, `roll {roll}`)
	end
end)

lib.test("200,000 rolls land where the sign says", function()
	local pick, odds = lib.pick(3), LiveOdds.of(EGG, { owned = {}, luck = 1, misses = 0 })
	local count: { [string]: number } = {}
	for _ = 1, 200_000 do
		local item = LiveOdds.pick(odds, (pick(1, 1_000_000) - 1) / 1_000_000)
		count[item] = (count[item] or 0) + 1
	end
	for _, c in odds do
		lib.near(count[c.item] / 200_000, c.chance, 0.004, c.item)
	end
	lib.same(LiveOdds.pick(odds, 0.7), "Fox", "the edge belongs to the next one")
	lib.same(LiveOdds.pick(odds, 1), "Crown", "never nothing")
end)

lib.test("percent as text keeps four places after the first digit, and says when it misses 100", function()
	local shown, off = LiveOdds.show({ { item = "a", chance = 0.7 }, { item = "b", chance = 0.3 } })
	lib.same(shown[1], "70%")
	lib.same(off, false)
	local thirds = { { item = "a", chance = 1 / 3 }, { item = "b", chance = 1 / 3 }, { item = "c", chance = 1 / 3 } }
	local text, misses = LiveOdds.show(thirds)
	lib.same(text[1], "33.3333%")
	lib.same(misses, true)
	lib.same(LiveOdds.show({ { item = "a", chance = 0.000012345678 } })[1], "0.0012346%")
	lib.same(LiveOdds.show({ { item = "color", chance = 1 / 16777216 } })[1], "0.0000059605%")
end)

lib.test("the stamp changes with the odds", function()
	local a = LiveOdds.of(EGG, { owned = {}, luck = 1, misses = 0 })
	lib.same(LiveOdds.stamp(a), LiveOdds.stamp(LiveOdds.of(EGG, { owned = {}, luck = 1, misses = 3 })))
	assert(LiveOdds.stamp(a) ~= LiveOdds.stamp(LiveOdds.of(EGG, { owned = {}, luck = 1.5, misses = 0 })))
end)

local ROBUX_EGG: OfferGate.Offer = { random = true, odds = false, robux = true }
local function with(more: { [string]: any }): OfferGate.Offer
	local offer: any = { random = false, odds = false, robux = false }
	for k, v in more do
		offer[k] = v
	end
	return offer
end

lib.test("a restricted or unknown player never sees a paid random item", function()
	local offers = {
		ROBUX_EGG,
		with({ random = true, currency = "Coins" }),
		with({ odds = true, robux = true }), -- a luck potion
		with({ odds = true, currency = "Coins" }),
	}
	local sold = { Coins = true }
	for _, offer in offers do
		lib.same(OfferGate.treat(offer, sold, { ArePaidRandomItemsRestricted = true }), "hide")
		lib.same(OfferGate.treat(offer, sold, nil), "hide", "no answer")
		lib.same(OfferGate.treat(offer, sold, {}), "hide", "an answer without the field")
		lib.same(OfferGate.treat(offer, sold, { ArePaidRandomItemsRestricted = false }), "sell")
	end
	local fixed = with({ random = true, robux = true, fixed = { item = "Sword", price = 200 } })
	lib.same(OfferGate.treat(fixed, sold, nil), "fixed")
end)

lib.test("coins make an egg paid only when Robux can buy coins", function()
	local egg = with({ random = true, currency = "Coins" })
	lib.same(OfferGate.isPaidRandom(egg, {}), false)
	lib.same(OfferGate.treat(egg, {}, nil), "sell")
	lib.same(OfferGate.isPaidRandom(egg, { Coins = true }), true)
	lib.same(OfferGate.treat(with({ robux = true }), {}, nil), "sell", "a plain sword")
end)

lib.test("the fixed price is the price of a roll over its chance", function()
	lib.same(OfferGate.fixedPrice(10, 0.05), 200)
	lib.same(OfferGate.fixedPrice(25, 0.3), 84)
	lib.same(pcall(OfferGate.fixedPrice, 10, 0), false)
end)

lib.test("paid items move only between players who both may, at price levels that fit", function()
	local yes = { IsPaidItemTradingAllowed = true }
	local full, half = { policy = yes, level = 1000 }, { policy = yes, level = 500 }
	lib.same(OfferGate.mayMove("gift", full, half, 0), true)
	lib.same(OfferGate.mayMove("gift", half, full, 0), false, "bought cheap, given to somebody who pays full")
	lib.same(OfferGate.mayMove("trade", full, half, 0), false)
	lib.same(OfferGate.mayMove("trade", full, half, 500), true)
	lib.same(
		OfferGate.mayMove("trade", full, { policy = { IsPaidItemTradingAllowed = false }, level = 1000 }, 0),
		false
	)
	lib.same(OfferGate.mayMove("trade", { level = 1000 }, full, 0), false)
	lib.same(OfferGate.mayMove("gift", { policy = yes }, half, 1000), false, "level unknown")
end)

local PLAN: CoinFlow.Plan = {
	sources = { { name = "rounds", perHour = 600 }, { name = "login", perDay = 100 } },
	ladder = { base = 200, growth = 1.25, steps = 25, income = 0.15 },
	upkeep = 0.2,
}

lib.test("coins never appear or vanish between two days", function()
	for _, kind in { { hours = 0.5, every = 1, gift = 50 }, { hours = 3, every = 2, gift = 0 } } do
		local wallet = kind.gift
		for _, d in CoinFlow.run(PLAN, kind, 60) do
			wallet += d.earned - d.spent
			lib.near(d.wallet, wallet, 1e-6)
			assert(d.wallet >= 0, "a wallet below 0")
		end
	end
end)

lib.test("the numbers in the guide: a casual and a keen player over 30 days", function()
	local casual = CoinFlow.run(PLAN, { hours = 0.5, every = 1, gift = 50 }, 30)
	local keen = CoinFlow.run(PLAN, { hours = 3, every = 1, gift = 50 }, 30)
	lib.same(casual[30].step, 17)
	lib.same(CoinFlow.read(casual, 25).longestIdle, 2)
	lib.same(CoinFlow.read(casual, 25).emptyOn, nil)
	lib.same(CoinFlow.read(keen, 25).emptyOn, 13)
	lib.near(CoinFlow.read(keen, 25).hoard, 14, 0.2)
	local steep = table.clone(PLAN)
	steep.ladder = { base = 200, growth = 1.6, steps = 25, income = 0.1 }
	lib.same(CoinFlow.read(CoinFlow.run(steep, { hours = 0.5, every = 1, gift = 50 }, 30), 25).longestIdle, 9)
	lib.same(CoinFlow.run(PLAN, { hours = 1, every = 3, gift = 0 }, 3)[2].earned, 0, "a day not played")
end)

local OFFERS: { [string]: Perks.Offer } = {
	vip = { perks = { "lounge", "x2" }, bonus = { Hat = 1 } },
	club = { perks = { "x2", "emotes" } },
}

lib.test("a trial opens the door and gives nothing to keep", function()
	local given = {}
	local trial = Perks.fromPass({ Owned = false, Active = true })
	lib.same(trial, "trial")
	lib.same(Perks.now(OFFERS, { vip = trial, club = "none" }, {}).lounge, true)
	lib.same(next(Perks.bonusDue(OFFERS, { vip = trial }, given)), nil)
	local owned = Perks.fromPass({ Owned = true, Active = true })
	lib.same(Perks.bonusDue(OFFERS, { vip = owned }, given).Hat, 1)
	lib.same(next(Perks.bonusDue(OFFERS, { vip = owned }, given)), nil, "once")
	lib.same(
		Perks.now(OFFERS, { vip = Perks.fromPass({ Owned = false, Active = false }), club = "none" }, {}).lounge,
		nil
	)
end)

lib.test("the end of one offer leaves what another one gives, and a failed call takes nothing away", function()
	local both = Perks.now(OFFERS, { vip = "owned", club = "subscribed" }, {})
	lib.same(both.emotes, true)
	local after = Perks.now(OFFERS, { vip = "owned", club = "none" }, both)
	lib.same(after.emotes, nil)
	lib.same(after.x2, true)
	local blind = Perks.now(OFFERS, { vip = Perks.fromPass(nil), club = "none" }, after)
	lib.same(blind.lounge, true)
	lib.same(Perks.now(OFFERS, {}, {}).lounge, nil, "unknown from the start is a no")
end)

local function total(profiles: { TradeLedger.Profile }, item: string): number
	local n = 0
	for _, p in profiles do
		n += p.items[item] or 0
		for _, hold in p.holds do
			n += hold.give[item] or 0
		end
	end
	return n
end
local function save(p: TradeLedger.Profile): TradeLedger.Profile
	return { items = table.clone(p.items), holds = table.clone(p.holds) }
end

lib.test("a trade cut off after any step ends whole on both sides", function()
	for cut = 0, 5 do
		local a: TradeLedger.Profile = { items = { Sword = 1, Gem = 5 }, holds = {} }
		local b: TradeLedger.Profile = { items = { Pet = 1 }, holds = {} }
		local storeA, storeB = save(a), save(b)
		local decision: TradeLedger.Verdict? = nil
		local steps = {
			function()
				assert(TradeLedger.hold(a, "t1", { Sword = 1, Gem = 2 }, { Pet = 1 }))
				storeA = save(a)
			end,
			function()
				assert(TradeLedger.hold(b, "t1", { Pet = 1 }, { Sword = 1, Gem = 2 }))
				storeB = save(b)
			end,
			function()
				decision = TradeLedger.decide(decision, "done")
			end,
			function()
				TradeLedger.settle(a, "t1", decision :: TradeLedger.Verdict)
				storeA = save(a)
			end,
			function()
				TradeLedger.settle(b, "t1", decision :: TradeLedger.Verdict)
				storeB = save(b)
			end,
		}
		for i = 1, cut do
			steps[i]()
		end
		-- The server is gone. Each side loads later, finds a hold and asks the decision, writing "cancelled" if empty.
		for _, p in { storeB, storeA } do
			for id in table.clone(p.holds) do
				local verdict: TradeLedger.Verdict = TradeLedger.decide(decision, "cancelled")
				decision = verdict
				TradeLedger.settle(p, id, verdict)
				lib.same(TradeLedger.settle(p, id, verdict), false, "a second time does nothing")
			end
		end
		local traded = cut >= 3
		lib.same(storeA.items.Pet, if traded then 1 else nil, `cut after {cut}`)
		lib.same(storeB.items.Sword, if traded then 1 else nil)
		lib.same(storeA.items.Gem, if traded then 3 else 5)
		for item, count in { Sword = 1, Pet = 1, Gem = 5 } :: { [string]: number } do
			lib.same(total({ storeA, storeB }, item), count, `{item}, cut after {cut}`)
		end
	end
end)

lib.test("what is held can't be used twice, and odd counts are refused", function()
	local a: TradeLedger.Profile = { items = { Sword = 1 }, holds = {} }
	lib.same(TradeLedger.hold(a, "t1", { Sword = 1 }, {}), true)
	lib.same(TradeLedger.hold(a, "t2", { Sword = 1 }, {}), false)
	lib.same(TradeLedger.hold(a, "t1", {}, {}), false, "the same trade")
	local b: TradeLedger.Profile = { items = { Gem = 5 }, holds = {} }
	for _, count in { -1, 0, 0.5, 0 / 0, math.huge, 6 } do
		lib.same(TradeLedger.hold(b, "t3", { Gem = count }, {}), false, `{count}`)
	end
	lib.same(TradeLedger.hold(b, "t3", { Gem = 5 }, {}), true)
	lib.same(b.items.Gem, nil)
	lib.same(TradeLedger.decide("cancelled", "done"), "cancelled", "the first word stands")
end)

lib.test("a video is offered only when it is allowed, safe, ready and not too much", function()
	local rules: AdOffer.Rules = { gap = 300, perDay = 3, firstAfter = 120 }
	local seen: AdOffer.Seen = { day = 0, count = 0, last = -1e9 }
	local function at(now: number, more: { [string]: any }?): string
		local m: any = { now = now, played = 600, safe = true, allowed = true, ready = true }
		for k, v in more or {} :: { [string]: any } do
			m[k] = v
		end
		return select(2, AdOffer.may(rules, seen, m))
	end
	lib.same(at(1000), "ok")
	lib.same(at(1000, { allowed = false }), "policy")
	lib.same(at(1000, { safe = false }), "not safe")
	lib.same(at(1000, { played = 119 }), "too early")
	lib.same(at(1000, { ready = false }), "no ad")
	seen = AdOffer.watched(seen, 1000)
	lib.same(at(1299), "too soon")
	lib.same(at(1300), "ok")
	seen = AdOffer.watched(AdOffer.watched(seen, 1300), 1600)
	lib.same(at(9000), "enough today")
	lib.same(at(86400 + 10), "ok", "a new day")
	local rate, often = AdOffer.read(1000, 180, 540)
	lib.near(rate, 0.18, 1e-12)
	lib.near(often, 3, 1e-12)
	lib.same(AdOffer.read(0, 0, 0), 0)
end)

lib.test("a video that may not be shown is a no, not only a word, and a new day starts at zero", function()
	local rules: AdOffer.Rules = { gap = 300, perDay = 2, firstAfter = 120 }
	local seen: AdOffer.Seen = { day = 0, count = 0, last = -1e9 }
	local function may(now: number, played: number, safe: boolean, allowed: boolean): boolean
		return (AdOffer.may(rules, seen, { now = now, played = played, safe = safe, allowed = allowed, ready = true }))
	end
	lib.same(may(1000, 120, true, true), true, "at the first moment")
	lib.same(may(1000, 119, true, true), false, "too early")
	lib.same(may(1000, 600, false, true), false, "not safe")
	lib.same(may(1000, 600, true, false), false, "policy")
	seen = AdOffer.watched(seen, 1000)
	lib.same(seen.count, 1)
	lib.same(may(1299, 600, true, true), false, "too soon")
	seen = AdOffer.watched(seen, 1300)
	lib.same(may(9000, 600, true, true), false, "enough")
	seen = AdOffer.watched(seen, 86400 + 1000)
	lib.same(seen.count, 1, "the first of the new day")
	lib.same(may(86400 + 1300, 600, true, true), true, "the second of the new day")
	lib.same(select(2, AdOffer.read(1000, 0, 0)), 0, "nobody watched")
end)

lib.test("a trade refuses endless counts, keeps the last one and says that it settled", function()
	lib.same(TradeLedger.covers({ gem = math.huge }, { gem = math.huge }), false)
	local p: TradeLedger.Profile = { items = { gem = 2 }, holds = {} }
	lib.same(TradeLedger.hold(p, "t", { gem = 1 }, { hat = 1 }), true)
	lib.same(p.items.gem, 1, "one of two is left")
	lib.same(TradeLedger.settle(p, "t", "done"), true)
	lib.same(TradeLedger.settle(p, "t", "done"), false, "the second time")
	lib.same(p.items.hat, 1)
end)

lib.test("a step that costs exactly the wallet is bought", function()
	local plan: CoinFlow.Plan = {
		sources = { { name = "daily", perDay = 100 } },
		ladder = { base = 100, growth = 2, steps = 2, income = 0 },
		upkeep = 0,
	}
	local days = CoinFlow.run(plan, { hours = 1, every = 1, gift = 0 }, 3)
	lib.same(days[1].step, 1)
	lib.same(days[1].wallet, 0)
	lib.same(days[1].idle, 0)
	lib.same(days[2].idle, 1)
	lib.same(days[3].step, 2, "200 after two more days")
	lib.same(CoinFlow.read(days, 2).longestIdle, 1)
	lib.same(CoinFlow.read({}, 2).hoard, 0, "no days, no hoard")
end)

lib.test("a chance outside 0 to 1 has no fair price", function()
	lib.same(OfferGate.fixedPrice(10, 1), 10)
	lib.same(pcall(OfferGate.fixedPrice, 10, 1.5), false)
	lib.same(pcall(OfferGate.fixedPrice, 10, 0), false)
end)

lib.done("money")

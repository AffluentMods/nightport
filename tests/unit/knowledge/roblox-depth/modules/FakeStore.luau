--!strict
-- A data store for tests: the same calls as the real one, and it fails, waits and repeats when you tell it to.
export type Plan = { failBefore: boolean?, failAfter: boolean?, rival: ((any) -> any)? }
export type Store = { values: { [string]: any }, plans: { Plan }, writes: number, calls: number }
local FakeStore = {}
FakeStore.__index = FakeStore

local function copy(value: any): any
	if type(value) ~= "table" then
		return value
	end
	local out = {}
	for k, v in value do
		assert(type(v) ~= "function" and type(v) ~= "thread", `can't save {k}`)
		out[k] = copy(v)
	end
	return out
end

function FakeStore.new()
	return setmetatable({ values = {}, plans = {}, writes = 0, calls = 0 } :: Store, FakeStore)
end
export type FakeStore = typeof(FakeStore.new())

-- What the next calls run into, one plan for each call.
function FakeStore.next(self: FakeStore, ...: Plan)
	for _, plan in { ... } do
		table.insert(self.plans, plan)
	end
end

function FakeStore.GetAsync(self: FakeStore, key: string): any
	local plan = table.remove(self.plans, 1) or {} :: Plan
	assert(not plan.failBefore, "502: the store didn't answer")
	return copy(self.values[key])
end

function FakeStore.UpdateAsync(self: FakeStore, key: string, change: (any) -> any): any
	local plan = table.remove(self.plans, 1) or {} :: Plan
	assert(not plan.failBefore, "502: nothing was written")
	self.calls += 1
	local new = change(copy(self.values[key]))
	if plan.rival then
		-- Another server wrote in between: the result above is thrown away and the function runs again.
		self.values[key] = copy(plan.rival(copy(self.values[key])))
		self.calls += 1
		new = change(copy(self.values[key]))
	end
	if new == nil then
		return nil
	end
	self.values[key] = copy(new)
	self.writes += 1
	assert(not plan.failAfter, "504: written, but the answer got lost")
	return copy(new)
end

return FakeStore

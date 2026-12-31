--!strict
-- Spreads building over frames: the nearest job first, never longer than a few milliseconds at a time, and a job
-- nobody needs any more is dropped before it starts. clock is os.clock.
local WorkQueue = {}

export type Job = { key: string, x: number, z: number, run: () -> () }
export type Queue = { jobs: { [string]: Job }, waiting: number, failed: { [string]: string } }

function WorkQueue.new(): Queue
	return { jobs = {}, waiting = 0, failed = {} }
end

-- The same key twice is one job, the newer one.
function WorkQueue.add(q: Queue, job: Job)
	if q.jobs[job.key] == nil then
		q.waiting += 1
	end
	q.jobs[job.key] = job
end

function WorkQueue.drop(q: Queue, keep: (Job) -> boolean): number
	local dropped = 0
	for key, job in q.jobs do
		if not keep(job) then
			q.jobs[key] = nil
			q.waiting -= 1
			dropped += 1
		end
	end
	return dropped
end

-- Runs jobs until the budget is used, at least one so that it always ends. Gives how many ran.
function WorkQueue.step(q: Queue, x: number, z: number, budget: number, clock: () -> number): number
	local started, ran = clock(), 0
	if q.waiting == 0 then
		return 0
	end
	local order: { { job: Job, d: number } } = table.create(q.waiting)
	for _, job in q.jobs do
		table.insert(order, { job = job, d = (job.x - x) ^ 2 + (job.z - z) ^ 2 })
	end
	table.sort(order, function(a, b)
		return if a.d == b.d then a.job.key < b.job.key else a.d < b.d
	end)
	for _, o in order do
		if ran > 0 and clock() - started >= budget then
			break
		end
		-- One bad job is noted and doesn't stop the others.
		q.jobs[o.job.key] = nil
		q.waiting -= 1
		local ok, err = (pcall :: any)(o.job.run)
		if not ok then
			q.failed[o.job.key] = tostring(err)
		end
		ran += 1
	end
	return ran
end

return WorkQueue

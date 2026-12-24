-- The service's own id for a 3D model being made, so it can be picked up again after a restart.
ALTER TABLE create_jobs ADD COLUMN remote_task_id TEXT;

-- What was still waiting for a yes was priced too low, or asked for something no service here makes.
UPDATE create_jobs
   SET status = 'denied', approval_token = NULL, error = 'Prices were corrected in 1.2.88. Queue it again to run it.'
 WHERE status = 'pending_approval';

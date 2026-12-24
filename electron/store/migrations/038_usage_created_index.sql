-- 038: covering index on usage_events(created_at, ...) so usageReport (called when turns finish)
-- uses a covering index range scan instead of scanning every historical usage row.
CREATE INDEX IF NOT EXISTS usage_events_created_idx
  ON usage_events (created_at, provider, input_tokens, output_tokens, cost_usd, exact);

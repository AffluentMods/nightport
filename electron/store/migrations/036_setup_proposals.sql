-- 036: setup proposals another AI makes through propose_setup (electron/setup/bridge.ts). Pending
-- until affluent approves or denies it in Nightport; a pending one older than a day is dropped.
-- Never holds a key: propose_setup refuses anything that looks like one.
CREATE TABLE setup_proposals (
  id          INTEGER PRIMARY KEY,
  payload     TEXT NOT NULL,
  source      TEXT NOT NULL,
  status      TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'denied')),
  created_at  INTEGER NOT NULL,
  decided_at  INTEGER
);
CREATE INDEX setup_proposals_pending ON setup_proposals (status, created_at);

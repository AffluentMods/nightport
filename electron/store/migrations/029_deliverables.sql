-- 029: deliverables, the review feed. A chat hands work in with submit_for_review (a design doc, a build
-- or an asset): it points at files already on disk and a commit, and always starts pending. Only
-- affluent sets the verdict (approved, or changes asked with a note). A playtest's result is attached to
-- the build it tested (checks_json), never a row of its own. Gone with its chat or project.
CREATE TABLE deliverables (
  id            INTEGER PRIMARY KEY,
  project_id    INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  chat_id       INTEGER NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
  kind          TEXT NOT NULL CHECK (kind IN ('design_doc', 'build', 'asset')),
  title         TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
  summary       TEXT NOT NULL DEFAULT '' CHECK (length(summary) <= 4000),
  files_json    TEXT NOT NULL DEFAULT '[]',
  commit_sha    TEXT CHECK (commit_sha IS NULL OR length(commit_sha) BETWEEN 7 AND 64),
  branch        TEXT CHECK (branch IS NULL OR length(branch) <= 255),
  checks_json   TEXT,
  status        TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'changes_asked')),
  reviewer_note TEXT CHECK (reviewer_note IS NULL OR length(reviewer_note) <= 20000),
  created_at    TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at    TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX deliverables_status ON deliverables(status, created_at);
CREATE INDEX deliverables_chat ON deliverables(chat_id);
CREATE INDEX deliverables_project ON deliverables(project_id);

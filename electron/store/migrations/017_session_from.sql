-- 017: editing and retrying (2026-11-23). When I edit a message I sent, or retry a reply, the chat is
-- cut back to before that message and the model's next session starts from there. This remembers
-- where the model's current session began, as the place in the chat (ord) of the first message
-- sent in it: Claude can resume at one of its own replies only if that reply came from this
-- session; anything earlier reaches a new session as a recap. NULL: the chat has never been cut.
ALTER TABLE chats ADD COLUMN session_from_ord INTEGER;

/**
 * What a new chat may do before anybody chose, for every page that says it. True from 2.0 on: the app settles it at
 * its first start (Store.settleNewChatMode). The guide pages have
 * their own words, from electron/shared/guide.ts. tests/unit/site-words.test.ts holds them all together.
 */
export const NEW_CHATS = 'On a new install, a new Claude chat starts on Asks first.';
/** For somebody who updates: nothing changes for them. */
export const HAD_IT_BEFORE = 'If you had Nightport before 2.0, new chats still start on Auto, which changes files and runs commands without asking.';
/** Only Claude can ask. The app says what the others do in src/components/chat20/aiPermissions.ts. */
export const ONLY_CLAUDE_ASKS =
	'ChatGPT and Gemini can’t ask before each step. ChatGPT stays in the folder your project is in, but on Windows its commands can still delete files outside it. Gemini works without asking, deletes included.';

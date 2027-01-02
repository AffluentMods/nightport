import { ZESTSSH_IPC_SCHEMAS } from '../zestssh/ipc';
import { MAX_BUILDERS } from '../shared/team-limits';
import { WORKSPACE_IDS } from '../shared/workspace';
import { z } from 'zod';
import { MAX_ATTEMPTS } from '../shared/compare';
import {
  BUDGET_TIER_IDS,
  BUDGET_WINDOWS,
  LIMIT_POLICIES,
  TASK_DOMAINS,
  AUTHORS,
  CHAT_ROLES,
  DELIVERABLE_STATUSES,
  EFFORT_LEVELS,
  HANDOFF_STATUSES,
  BRAIN_CARD_CREATABLE_TYPES,
  BRAIN_CARD_PRESETS,
  BRAIN_CARD_SORTS,
  BRAIN_CARD_STATUSES,
  BRAIN_CARD_TYPES,
  HUDDLE_TEXT_MAX,
  MAX_MESSAGE_FILES,
  PERMISSION_MODES,
  PROVIDER_IDS,
  TIER_PROVIDERS,
  TIER_ROLES,
} from '../shared/types';
import { GAME_CHECK_IDS } from '../shared/game';
import { STUDIO_MODES, STUDIO_ROLE_IDS } from '../shared/game-studio';
import { MCP_NAME, MCP_TRANSPORTS } from '../shared/mcp';
import { PROJECT_PROFILE_IDS } from '../shared/project-profiles';
import { VERSION_PROVIDERS } from '../shared/profiles';
import { SIGN_IN_AIS } from '../shared/sign-in';
import { MAX_ASKS } from '../shared/proof';
import { MAX_WAV_BYTES, VOICE_MIME } from '../shared/voice';
import { FREE_AI_SIZES } from '../shared/free-ai';

// Every IPC channel and the exact input it accepts. The main process validates every call against
// this before doing anything; unknown keys, wrong types and out-of-range values are rejected.

const id = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
/** A connection's, profile's or crew's id: a uuid v4. */
const uuidId = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
const profileInput = z.strictObject({
  name: z.string().max(200),
  connectionId: uuidId,
  model: z.string().max(200),
  icon: z.string().max(40),
  color: z.string().max(20),
  effort: z.enum(['low', 'medium', 'high']).nullable(),
  always: z.string().max(2000).optional(),
  order: z.number().int().optional(),
});
/** A Claude account's id: lowercase letters, digits and dashes. */
const accountId = z.string().regex(/^[a-z0-9-]{1,30}$/);
/** My own version of an AI I am signed in to. */
const versionInput = z.strictObject({
  name: z.string().max(200),
  on: z.strictObject({ provider: z.enum(VERSION_PROVIDERS), account: accountId.nullable() }),
  model: z.string().max(200),
  icon: z.string().max(40),
  color: z.string().max(20),
  effort: z.enum(['low', 'medium', 'high']).nullable(),
  always: z.string().max(2000).optional(),
});
const whichAi = z.strictObject({ ai: z.enum(SIGN_IN_AIS) });
const title = z.string().trim().min(1).max(200);
const folderName = z.string().trim().min(1).max(80);
/** A new chat on a model, for a Hivemind or a team. */
const newMember = z.strictObject({
  provider: z.enum(PROVIDER_IDS),
  claudeAccount: accountId.nullable().optional(),
  codexAccount: accountId.nullable().optional(),
  profileId: uuidId.nullable().optional(),
  title: z.string().trim().min(1).max(80).optional(),
});
/** A place on a team: a chat I have, or a new one. */
const teamSeat = z.union([z.strictObject({ chatId: id }), newMember]);
/** What I chose for a game studio (electron/games/studio.ts). */
const studioRoleId = z.enum(STUDIO_ROLE_IDS);
/** Only what WeldBox and Nightport write as a game's id. */
const knowledgeTopic = z.string().regex(/^[a-z0-9-]{1,160}$/);
const robloxGameId = z.string().regex(/^[A-Za-z0-9._-]{1,80}$/);
const modelName = z
  .string()
  .trim()
  .min(1)
  .max(200)
  .regex(/^[A-Za-z0-9._:\-[\]]+$/);
const studioChoices = {
  workspaces: z
    .array(z.enum(WORKSPACE_IDS))
    .min(1)
    .max(WORKSPACE_IDS.length)
    .refine((ids) => new Set(ids).size === ids.length)
    .optional(),
  projectId: id,
  mode: z.enum(STUDIO_MODES).optional(),
  assignments: z
    .array(z.strictObject({ chatId: id, roleId: studioRoleId.nullable() }))
    .max(500)
    .optional(),
  create: z
    .array(
      z.strictObject({
        roleId: studioRoleId,
        seat: z.strictObject({
          model: modelName.optional(),
          effort: z.enum(EFFORT_LEVELS).optional(),
          provider: z.enum(PROVIDER_IDS),
          claudeAccount: accountId.nullable().optional(),
          codexAccount: accountId.nullable().optional(),
          profileId: uuidId.nullable().optional(),
        }),
      }),
    )
    .max(STUDIO_ROLE_IDS.length)
    .optional(),
};
const none = z.undefined();
/** `again`: not an answer from some seconds ago ("Check again"). */
const lookAgain = z.strictObject({ again: z.boolean().optional() }).optional();
const uuid = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);
const requestId = z.string().min(1).max(200);
/** What I set for one huddle: when it ends, and whether one disagrees on purpose. */
const huddleRules = {
  rounds: z.union([z.literal(1), z.literal(3)]).optional(),
  critic: z.boolean().optional(),
  answer: z.boolean().optional(),
};
/** One attempt of a comparison: who makes it, and on which model. */
const comparePick = z.strictObject({
  provider: z.enum(['claude', 'codex', 'gemini']),
  claudeAccount: accountId.nullable().optional(),
  codexAccount: accountId.nullable().optional(),
  model: modelName.nullable(),
  name: z.string().trim().min(1).max(80),
});
/** A path inside a chat folder, like artifacts/notes.md. The main process checks it stays inside. */
const chatPath = z
  .string()
  .min(1)
  .max(500)
  .regex(/^(files|artifacts|logs|temp)[\\/]/);
/** A file the viewer may show: in the chat's folder (relative), or absolute (main checks where). */
/** A link as the model wrote it, and the file it's written in. */
const linkText = z.string().min(1).max(4000);
const linkFrom = z.string().min(1).max(1000);
const fileRef = z.union([
  chatPath,
  z
    .string()
    .min(3)
    .max(4096)
    .regex(/^([a-zA-Z]:[\\/]|\/)/),
]);
const relPath = z
  .string()
  .min(1)
  .max(4096)
  .refine((p) => !p.includes('\0'), 'no NUL bytes');
/** A note's path relative to the vault. The main process refuses dot folders and anything outside. */
const vaultPath = z
  .string()
  .min(1)
  .max(1000)
  .refine((p) => !p.includes('\0'), 'no NUL bytes');
const question = z.string().trim().min(1).max(2000);
/** An MCP server's name as saved (shared/mcp.ts). */
const mcpServerName = z.string().regex(MCP_NAME);
/** A server as the form has it: saved by mcp:save, tried without saving by mcp:probe. */
const mcpSave = z.strictObject({
  server: z.strictObject({
    name: z.string().trim().min(1).max(40),
    transport: z.enum(MCP_TRANSPORTS),
    command: z.string().max(500).nullable().optional(),
    args: z.array(z.string().max(2000)).max(100).optional(),
    url: z.string().max(2000).nullable().optional(),
    // A value of null keeps the one already saved.
    secrets: z
      .array(z.strictObject({ name: z.string().trim().min(1).max(100), value: z.string().max(10_000).nullable() }))
      .max(50),
    enabled: z.boolean().optional(),
    trustReadOnly: z.boolean().optional(),
    projectIds: z.array(z.number().int().positive()).max(200).nullable().optional(),
  }),
  replacing: mcpServerName.nullable().optional(),
});

/** A project/workspace budget target id. */
const gameId = z.string().trim().min(1).max(120);
const percent = z.number().min(0).max(100);
const modelRef = z.strictObject({ provider: z.enum(PROVIDER_IDS), model: z.string().max(200).nullable().optional() });

const cardId = z.string().min(1).max(300);
const cardScope = z.string().min(1).max(120);
const cardProps = z.strictObject({
  type: z.enum(BRAIN_CARD_TYPES),
  domain: z.string().max(80),
  status: z.enum(BRAIN_CARD_STATUSES),
  lastVerified: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable(),
  reviewCycleDays: z.number().int().min(1).max(3650).nullable(),
});
const cardCreateProps = z.strictObject({
  type: z.enum(BRAIN_CARD_CREATABLE_TYPES),
  domain: z.string().max(80),
  status: z.enum(BRAIN_CARD_STATUSES),
  lastVerified: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable(),
  reviewCycleDays: z.number().int().min(1).max(3650).nullable(),
});

const terminalCols = z.number().int().min(2).max(1000);
const terminalRows = z.number().int().min(1).max(500);

/** Files of a plan, by their full paths. They only ever pick from that plan: a path that isn't in it does nothing. */
const undoFiles = z.array(z.string().min(1).max(40_000)).max(100_000).optional();

export const contract = {
  'app:info': none,
  'app:keepAwake': none,
  'app:setKeepAwake': z.strictObject({ enabled: z.boolean() }),
  'app:openDataFolder': none,
  /** claude.ai's usage page, from Account & Usage: one fixed address, so no link prompt. */
  'app:openClaudeUsage': none,
  'app:openSupport': none,
  /** A text box's right-click menu: done by the window, so the page never reads the clipboard. */
  'app:edit': z.strictObject({ action: z.enum(['undo', 'cut', 'copy', 'paste', 'selectAll']) }),
  'app:openFolder': none,
  'app:markVersionSeen': none,
  /** The window's own buttons in the theme's colors (Settings, Look and text). */
  'app:setTitleBarColors': z.strictObject({
    color: z.string().regex(/^#[0-9a-fA-F]{6}$/),
    symbolColor: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  }),
  'app:moveNoticeSeen': none,
  'projects:list': none,
  'projects:pickFolder': none,
  'projects:add': z.strictObject({ path: z.string().min(1).max(1024) }),
  'projects:place': none,
  'projects:pickPlace': none,
  'projects:create': z.strictObject({ name: z.string().max(200) }),
  'projects:clone': z.strictObject({ address: z.string().max(500) }),
  'projects:stopClone': none,
  'projects:folders': none,
  'projects:remove': z.strictObject({ id }),
  'projects:move': z.strictObject({ id, folderId: id.nullable(), beforeId: id.nullable() }),
  'projects:setPinned': z.strictObject({ id, pinned: z.boolean() }),
  'projects:setLead': z.strictObject({ id, chatId: id.nullable() }),
  'projects:general': none,
  'projectFolders:list': none,
  'projectFolders:create': z.strictObject({ name: folderName }),
  'projectFolders:rename': z.strictObject({ id, name: folderName }),
  'projectFolders:setCollapsed': z.strictObject({ id, collapsed: z.boolean() }),
  'projectFolders:setColor': z.strictObject({
    id,
    color: z
      .string()
      .regex(/^#[0-9a-fA-F]{6}$/)
      .nullable(),
  }),
  'projectFolders:remove': z.strictObject({ id }),
  'projectFolders:addTrio': z.strictObject({ id }),
  'projectFolders:createHivemind': z.strictObject({
    projectId: id,
    folderId: id.nullable().optional(),
    folderName: folderName.optional(),
    members: z.array(newMember).min(1).max(12),
  }),
  'teams:list': none,
  'teams:create': z.strictObject({
    projectId: id,
    folderId: id.nullable().optional(),
    folderName: folderName.optional(),
    lead: teamSeat,
    builders: z.array(teamSeat).min(1).max(MAX_BUILDERS),
    jobs: z
      .array(z.strictObject({ name: z.string().trim().min(1).max(40), about: z.string().trim().max(600) }).nullable())
      .max(MAX_BUILDERS)
      .optional(),
    ideas: z.boolean(),
    planFirst: z.boolean().optional(),
    stopAt: z.number().int().min(10).max(100).nullable().optional(),
    goal: z.string().trim().max(20_000).optional(),
  }),
  'teams:setPaused': z.strictObject({ id, paused: z.boolean(), startPlan: z.literal(true).optional() }),
  'teams:setIdeas': z.strictObject({ id, ideas: z.boolean() }),
  'teams:setLead': z.strictObject({ id, chatId: id }),
  'teams:addBuilder': z.strictObject({ id, seat: teamSeat }),
  'teams:removeBuilder': z.strictObject({ id, chatId: id }),
  'teams:end': z.strictObject({ id }),
  'projectFolders:move': z.strictObject({ id, beforeId: id.nullable() }),
  'chats:list': z.strictObject({ projectId: id }),
  'chats:moveProject': z.strictObject({ chatId: id, from: id, projectId: id }),
  'chats:setTabPinned': z.strictObject({ id, pinned: z.boolean() }),
  'chats:setStarred': z.strictObject({ id, starred: z.boolean() }),
  'chats:setSnooze': z.strictObject({
    id,
    until: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/)
      .nullable(),
  }),
  'chats:sleepWorktree': z.strictObject({ chatId: id, forceTerminals: z.boolean().optional() }),
  'chats:linkWorktreeDeps': z.strictObject({ chatId: id }),
  'chats:openIn': z.strictObject({ chatId: id, where: z.enum(['terminal', 'explorer']) }),
  'chats:commands': z.strictObject({ chatId: id }),
  /** A file a step read or wrote: opened (or shown in its folder), if it's in the chat's project or folder. */
  'chats:openLink': z.strictObject({ chatId: id, target: linkText, from: linkFrom.optional() }),
  /** A link to a file or folder outside a chat's own pane, or one looked at for its right-click menu. */
  'links:open': z.strictObject({
    target: linkText,
    chatId: id.nullable(),
    from: linkFrom.nullable(),
    how: z.enum(['view', 'look', 'app', 'reveal']),
  }),
  'chats:openPath': z.strictObject({ chatId: id, path: z.string().min(1).max(1000), reveal: z.boolean().optional() }),
  'chats:markOpened': z.strictObject({ id }),
  'chats:watchDrafts': z.strictObject({ chatIds: z.array(id).max(64).nullable() }),
  'chats:setListFolder': z.strictObject({ chatId: id, folderId: id.nullable() }),
  'chats:place': z.strictObject({ chatId: id, folderId: id.nullable(), beforeId: id.nullable() }),
  'chats:retarget': z.strictObject({
    chatId: id,
    projectId: id.optional(),
    provider: z.enum(PROVIDER_IDS).optional(),
    claudeAccount: z.string().max(80).nullable().optional(),
    codexAccount: accountId.nullable().optional(),
  }),
  'chats:switchCost': z.strictObject({ chatId: id, provider: z.enum(PROVIDER_IDS) }),
  'chats:switchTo': z.strictObject({
    chatId: id,
    provider: z.enum(PROVIDER_IDS),
    claudeAccount: z.string().max(80).nullable().optional(),
    codexAccount: accountId.nullable().optional(),
    profileId: uuidId.nullable().optional(),
  }),
  'chats:pinned': none,
  'chats:activity': none,
  'chats:create': z.strictObject({
    projectId: id,
    title: title.optional(),
    provider: z.enum(PROVIDER_IDS).optional(),
    worktree: z.boolean().optional(),
    claudeAccount: accountId.optional(),
    /** A Codex chat's account (absent: the one I chose for new Codex chats). */
    codexAccount: accountId.optional(),
    /** A model-profile chat (the provider is then 'api'), or one on my own version of an AI I am signed in to. */
    profileId: uuidId.optional(),
    /** Optional team role (job description only; never grants permissions). */
    teamRole: z
      .strictObject({
        name: z.string().max(40),
        instruction: z.string().max(600),
      })
      .nullable()
      .optional(),
  }),
  'chats:setProfile': z.strictObject({ id, profileId: uuidId }),
  'chats:helpers': z.strictObject({ chatId: id }),
  'claudeAccounts:list': z.strictObject({ status: z.boolean() }),
  'claudeAccounts:add': z.strictObject({
    name: z
      .string()
      .trim()
      .min(1)
      .max(30)
      .regex(/^[\p{L}\p{N} ._-]+$/u, 'letters, numbers, spaces'),
  }),
  'claudeAccounts:remove': z.strictObject({ id: accountId }),
  'claudeAccounts:setHelper': z.strictObject({ id: accountId }),
  'accounts:list': z.strictObject({ status: z.boolean() }),
  'accounts:add': z.strictObject({
    provider: z.enum(['claude', 'codex']),
    name: z.string().trim().min(1).max(40),
  }),
  'accounts:rename': z.strictObject({
    provider: z.enum(['claude', 'codex']),
    id: accountId,
    name: z.string().trim().min(1).max(40),
  }),
  'accounts:remove': z.strictObject({ provider: z.enum(['claude', 'codex']), id: accountId }),
  'accounts:setForNewChats': z.strictObject({ provider: z.enum(['claude', 'codex']), id: accountId }),
  'accounts:openFolder': z.strictObject({ provider: z.enum(['claude', 'codex']), id: accountId }),
  'chats:archiveCheck': z.strictObject({ id }),
  'chats:rename': z.strictObject({ id, title }),
  'chats:archive': z.strictObject({ id }),
  'chats:archived': none,
  'chats:archivedText': z.strictObject({ id }),
  'chats:autoArchive': none,
  'chats:setAutoArchive': z.strictObject({
    enabled: z.boolean().optional(),
    days: z.number().int().min(1).max(365).optional(),
  }),
  'chats:runAutoArchive': none,
  'chats:dismissAutoArchived': z.strictObject({ chatId: id.optional() }).optional(),
  'chats:restore': z.strictObject({ id }),
  'chats:deleteForever': z.strictObject({ id }),
  'chats:discardIfEmpty': z.strictObject({ id }),
  'chats:setDraft': z.strictObject({ id, draft: z.boolean() }),
  'chats:snapshot': z.strictObject({
    chatId: id,
    tail: z.number().int().positive().max(1_000_000).optional(),
    reach: id.optional(),
    reachTool: id.optional(),
  }),
  'chats:find': z.strictObject({ chatId: id, query: z.string().trim().min(1).max(200) }),
  'chats:workspaceAccess': z.strictObject({ chatId: id }),
  'chats:setWorkspaceAccess': z.strictObject({ chatId: id, on: z.boolean() }),
  'chats:messagePage': z.strictObject({ chatId: id, before: id.nullable(), limit: z.number().int().min(1).max(100) }),
  'chats:send': z.strictObject({
    chatId: id,
    // Not trimmed here: a leading space is how a message that starts with "/" escapes being a
    // command (router rule 1), so the router decides what to strip.
    text: z
      .string()
      .max(200_000)
      .refine((s) => s.trim().length > 0, { message: 'empty' }),
    attachmentIds: z.array(id).max(MAX_MESSAGE_FILES).optional(),
  }),
  // Send now: stop the turn that's running, then send this at once (same rules as chats:send).
  'chats:sendNow': z.strictObject({
    chatId: id,
    text: z
      .string()
      .max(200_000)
      .refine((s) => s.trim().length > 0, { message: 'empty' }),
    attachmentIds: z.array(id).max(MAX_MESSAGE_FILES).optional(),
  }),
  'chats:editResend': z.strictObject({ chatId: id, messageId: id, text: z.string().trim().min(1).max(200_000) }),
  'chats:retry': z.strictObject({ chatId: id }),
  'chats:trouble': z.strictObject({ chatId: id }),
  'chats:waitForPlan': z.strictObject({ chatId: id }),
  'chats:queueList': z.strictObject({ chatId: id }),
  'chats:queueEdit': z.strictObject({ id, chatId: id.optional(), text: z.string().trim().min(1).max(100_000) }),
  'chats:queueRemove': z.strictObject({ id, chatId: id.optional() }),
  'chats:queueSendNow': z.strictObject({ id, chatId: id.optional() }),
  'chats:queueSendNext': z.strictObject({ chatId: id }),
  'chats:queueHold': z.strictObject({ id, chatId: id.optional(), held: z.boolean() }),
  'chats:queueMove': z.strictObject({ id, chatId: id.optional(), toChatId: id }),
  'chats:queueReorder': z.strictObject({ chatId: id, ids: z.array(id).min(1).max(200) }),
  'chats:interrupt': z.strictObject({ chatId: id }),
  /** A turn that fell silent: ends it, and with `again` its message goes once more. */
  'chats:silent': z.strictObject({ chatId: id, again: z.boolean() }),
  'chats:answerPermission': z.strictObject({
    chatId: id,
    requestId,
    allow: z.boolean(),
    message: z.string().max(2000).optional(),
    remember: z.boolean().optional(),
    always: z.boolean().optional(),
    server: z.enum(['once', 'always']).optional(),
    browserSite: z.boolean().optional(),
  }),
  'chats:setOptions': z.strictObject({
    chatId: id,
    model: modelName.nullable().optional(),
    effort: z.enum(EFFORT_LEVELS).nullable().optional(),
    ultra: z.boolean().optional(),
    permissionMode: z.enum(PERMISSION_MODES).optional(),
    allowEdits: z.boolean().optional(),
  }),
  'chats:rewind': z.strictObject({ chatId: id, messageId: id, dryRun: z.boolean() }),
  'chats:setPaused': z.strictObject({ chatId: id, paused: z.boolean() }),
  'chats:sendHeld': z.strictObject({ chatId: id }),
  'chats:setRole': z.strictObject({ chatId: id, role: z.enum(CHAT_ROLES).nullable() }),
  'chats:setTeamRole': z.strictObject({
    chatId: id,
    role: z
      .strictObject({
        name: z.string().max(40),
        instruction: z.string().max(600),
      })
      .nullable(),
  }),
  'routes:change': z.strictObject({ eventId: id, tier: z.union([z.literal(1), z.literal(2), z.literal(3)]) }),
  'deliverables:list': z.strictObject({
    projectId: id.optional(),
    status: z.enum(DELIVERABLE_STATUSES).optional(),
    chatId: id.optional(),
  }),
  'deliverables:get': z.strictObject({ id }),
  'deliverables:approve': z.strictObject({ id, note: z.string().max(20_000).optional() }),
  'deliverables:requestChanges': z.strictObject({
    id,
    note: z.string().trim().min(1).max(20_000),
    png: z
      .instanceof(Uint8Array)
      .refine(
        (data) =>
          data.length >= 24 &&
          data.length <= 20 * 1024 * 1024 &&
          [137, 80, 78, 71, 13, 10, 26, 10].every((v, i) => data[i] === v),
        'Expected a review PNG.',
      )
      .optional(),
  }),
  'deliverables:attachPlaytest': z.strictObject({
    id,
    checks: z
      .array(
        z.strictObject({
          name: z.string().trim().min(1).max(200),
          passed: z.boolean(),
          detail: z.string().max(2000).optional(),
        }),
      )
      .max(100),
    consoleErrors: z.number().int().min(0).max(1_000_000).optional(),
    consoleWarnings: z.number().int().min(0).max(1_000_000).optional(),
    firstError: z.string().max(10_000).optional(),
    players: z.number().int().min(0).max(100).optional(),
    screenshot: z.string().min(1).max(1000).optional(),
    tools: z.record(z.string().min(1).max(60), z.string().max(100)).optional(),
  }),
  'deliverables:pendingCards': none,
  'deliverables:answeredCards': none,
  'handoffs:list': z.strictObject({ status: z.enum(HANDOFF_STATUSES).optional(), chatId: id.optional() }),
  'handoffs:get': z.strictObject({ id }),
  'handoffs:send': z.strictObject({
    id,
    text: z.string().trim().min(1).max(200_000),
    confirmed: z.boolean(),
    targetChatId: id.optional(),
    newChatProvider: z.enum(PROVIDER_IDS).optional(),
  }),
  'handoffs:reject': z.strictObject({ id }),
  'tiers:list': none,
  'tiers:economics': none,
  'huddle:start': z.strictObject({
    folderId: id,
    topic: z.string().trim().min(1).max(HUDDLE_TEXT_MAX),
    memberIds: z.array(id).min(2).max(6),
    attachments: z.record(z.string().regex(/^\d+$/), z.array(id).max(MAX_MESSAGE_FILES)).optional(),
    /** Talk it through, or plan only and then each one works on its part. */
    mode: z.enum(['talk', 'plan']).optional(),
    ...huddleRules,
  }),
  'huddle:startChat': z.strictObject({
    chatId: id,
    topic: z.string().trim().min(1).max(HUDDLE_TEXT_MAX),
    /** The fresh chats that join: other models, or model profiles (by profile, up to a crew's size). */
    extras: z
      .array(
        z.union([
          z.strictObject({
            provider: z.enum(['claude', 'codex', 'gemini']),
            claudeAccount: z.string().min(1).max(100).nullable(),
            teamRole: z
              .strictObject({
                name: z.string().max(40),
                instruction: z.string().max(600),
              })
              .nullable()
              .optional(),
          }),
          z.strictObject({
            provider: z.literal('api'),
            profileId: uuidId,
            teamRole: z
              .strictObject({
                name: z.string().max(40),
                instruction: z.string().max(600),
              })
              .nullable()
              .optional(),
          }),
        ]),
      )
      .min(1)
      .max(7),
    attachments: z.array(id).max(MAX_MESSAGE_FILES).optional(),
    mode: z.enum(['talk', 'plan']).optional(),
    ...huddleRules,
  }),
  'huddle:add': z.strictObject({
    id,
    who: z.union([
      z.strictObject({ chatId: id }),
      z.strictObject({
        provider: z.enum(['claude', 'codex', 'gemini']),
        claudeAccount: z.string().min(1).max(100).nullable(),
      }),
      z.strictObject({ provider: z.literal('api'), profileId: uuidId }),
    ]),
  }),
  'huddle:guestModels': none,
  'huddle:setGuestModel': z.strictObject({
    provider: z.enum(['claude', 'codex', 'gemini']),
    claudeAccount: z.string().min(1).max(100).nullable(),
    model: modelName.nullable(),
    effort: z.enum(EFFORT_LEVELS).nullable(),
  }),
  'huddle:say': z.strictObject({
    id,
    text: z.string().trim().min(1).max(HUDDLE_TEXT_MAX),
    attachments: z.record(z.string().regex(/^\d+$/), z.array(id).max(MAX_MESSAGE_FILES)).optional(),
  }),
  'huddle:continue': z.strictObject({
    id,
    text: z.string().trim().min(1).max(HUDDLE_TEXT_MAX),
    attachments: z.record(z.string().regex(/^\d+$/), z.array(id).max(MAX_MESSAGE_FILES)).optional(),
  }),
  'huddle:finish': z.strictObject({ id }),
  'huddle:stop': z.strictObject({ id, sumUp: z.boolean().optional() }),
  'huddle:delete': z.strictObject({ id }),
  'huddle:pause': z.strictObject({ id }),
  'huddle:resume': z.strictObject({ id }),
  'huddle:extend': z.strictObject({ id }),
  'huddle:stopMember': z.strictObject({ id, chatId: id }),
  'huddle:leaveOut': z.strictObject({ id, chatId: id }),
  'huddle:get': z.strictObject({ folderId: id.optional(), chatId: id.optional(), id: id.optional() }),
  'huddle:list': none,
  'huddle:members': z.strictObject({ folderId: id.optional(), huddleId: id.optional() }),
  'huddle:files': z.strictObject({ id }),
  'huddle:filePreview': z.strictObject({ id, path: fileRef }),
  'huddle:fileOpen': z.strictObject({ id, path: fileRef }),
  'huddle:fileReveal': z.strictObject({ id, path: fileRef.optional() }),
  'tiers:set': z.strictObject({
    provider: z.enum(TIER_PROVIDERS),
    tier: z.union([z.literal(1), z.literal(2), z.literal(3)]),
    role: z.enum(TIER_ROLES),
    priority: z.number().int().min(0).max(1000),
    enabled: z.boolean(),
  }),
  'city:approvals': none,
  'city:work': none,
  'graph:snapshot': none,
  'brain:activity': none,
  'schedules:list': none,
  'schedules:create': z.strictObject({
    name: z.string().trim().min(1).max(120),
    prompt: z.string().trim().min(1).max(20000),
    provider: z.enum(['claude', 'codex', 'gemini']),
    claudeAccount: accountId.nullable().optional(),
    projectId: id,
    folderId: id.nullable(),
    mode: z.enum(['default', 'auto', 'plan']).optional(),
    cadence: z.strictObject({
      every: z.enum(['day', 'workday', 'week', 'month']),
      hour: z.number().int().min(0).max(23),
      minute: z.number().int().min(0).max(59),
      weekday: z.number().int().min(0).max(6).optional(),
      day: z.number().int().min(1).max(28).optional(),
    }),
  }),
  'schedules:update': z.strictObject({
    id,
    name: z.string().trim().min(1).max(120).optional(),
    prompt: z.string().trim().min(1).max(20000).optional(),
    cadence: z
      .strictObject({
        every: z.enum(['day', 'workday', 'week', 'month']),
        hour: z.number().int().min(0).max(23),
        minute: z.number().int().min(0).max(59),
        weekday: z.number().int().min(0).max(6).optional(),
        day: z.number().int().min(1).max(28).optional(),
      })
      .optional(),
    enabled: z.boolean().optional(),
  }),
  'schedules:remove': z.strictObject({ id }),
  'schedules:runNow': z.strictObject({ id }),
  'schedules:accept': z.strictObject({ id }),
  'reminders:list': none,
  'reminders:add': z.strictObject({
    chatId: id,
    at: z.number().int().positive(),
    text: z.string().trim().min(1).max(2000),
  }),
  'reminders:remove': z.strictObject({ id }),
  'brain:info': none,
  'brain:ask': z.strictObject({
    question: z.string().trim().min(1).max(2000),
    history: z.array(z.strictObject({ role: z.enum(['user', 'assistant']), text: z.string().max(4000) })).max(8),
    model: z.enum(['haiku', 'sonnet']),
    /** The project (or playbooks) the prompt bar is locked to: only its cards go with the question. */
    scope: cardScope.optional(),
    includePlaybooks: z.boolean().optional(),
  }),
  'graph:node': z.strictObject({ id: z.string().min(1).max(1200) }),
  'graph:brief': z.strictObject({ id: z.string().min(1).max(1200) }),
  'graph:reveal': z.strictObject({ id: z.string().min(1).max(1200) }),
  // The Brain's file card: open a changed or saved file in its own app, or put it in a chat's message box.
  'graph:open': z.strictObject({ id: z.string().min(1).max(1200) }),
  'graph:attach': z.strictObject({ id: z.string().min(1).max(1200), chatId: id.optional() }),
  // The assistant at the top of the window (electron/chat/assistant.ts).
  'assistant:get': none,
  'assistant:ask': z.strictObject({ text: z.string().trim().min(1).max(8000) }),
  'assistant:setModel': z.strictObject({
    provider: z.enum(PROVIDER_IDS),
    claudeAccount: z.string().max(80).nullable().optional(),
    profileId: z.string().max(80).nullable().optional(),
    /** Which of the provider's models (an Ollama model's name); null: the provider's default. */
    model: modelName.nullable().optional(),
  }),
  'assistant:reset': none,
  'assistant:answer': z.strictObject({
    id: z.number().int().positive(),
    accept: z.boolean(),
    only: z.array(z.string().max(60)).max(8).optional(),
  }),
  'assistant:undo': z.strictObject({ id: z.number().int().positive() }),
  'assistant:stop': none,
  'assistant:retry': z.strictObject({ turn: z.number().int().min(0).max(100000) }),
  'assistant:approveProposal': z.strictObject({
    id: z.string().trim().min(1).max(64),
    secrets: z
      .array(z.strictObject({ name: z.string().trim().min(1).max(100), value: z.string().max(10_000) }))
      .max(50)
      .optional(),
    projectIds: z.array(z.number().int().positive()).max(200).nullable().optional(),
    replaceExisting: z.boolean().optional(),
  }),
  'assistant:dismissProposal': z.strictObject({ id: z.string().trim().min(1).max(64) }),
  // The Brain's cards: Markdown notes with properties, indexed from the files (electron/cards).
  'cards:list': z
    .strictObject({
      scope: cardScope.optional(),
      includePlaybooks: z.boolean().optional(),
      preset: z.enum(BRAIN_CARD_PRESETS).optional(),
      type: z.enum(BRAIN_CARD_TYPES).optional(),
      status: z.enum(BRAIN_CARD_STATUSES).optional(),
      domain: z.string().max(80).optional(),
      query: z.string().max(300).optional(),
      sort: z.enum(BRAIN_CARD_SORTS).optional(),
      limit: z.number().int().min(1).max(2000).optional(),
    })
    .optional(),
  'cards:get': z.strictObject({ id: cardId }),
  'cards:save': z.strictObject({ id: cardId, props: cardProps, body: z.string().max(400_000).optional() }),
  'cards:create': z.strictObject({
    scope: cardScope,
    folder: z.string().max(300),
    title: z.string().trim().min(1).max(160),
    props: cardCreateProps,
    body: z.string().max(400_000),
  }),
  'cards:cover': z.strictObject({ id: cardId }),
  'cards:openExternal': z.strictObject({ id: cardId }),
  'cards:folders': z.strictObject({ scope: cardScope }),
  'cards:reindex': none,
  // A draft card from a chat or some text. It writes nothing: cards:create does, after I look.
  'cards:distill': z.union([
    z.strictObject({ chatId: id, kind: z.enum(['rule-card', 'adr']) }),
    z.strictObject({ text: z.string().trim().min(1).max(60_000), kind: z.enum(['rule-card', 'adr']) }),
  ]),
  'skills:list': none,
  'skills:refreshClaude': none,
  'skills:setMode': z.strictObject({ name: z.string().min(1).max(200), mode: z.enum(['always', 'fits', 'off']) }),
  'skills:read': z.strictObject({ name: z.string().min(1).max(200) }),
  'skills:which': z.strictObject({ text: z.string().min(1).max(2000) }),
  'skills:makeMine': z.strictObject({ name: z.string().min(1).max(200) }),
  'skills:create': z.strictObject({
    name: z.string().trim().min(1).max(64),
    description: z.string().trim().min(1).max(500),
  }),
  // A model drafts a skill (new, or a change to one) in a throwaway chat; the page shows the draft.
  'skills:draft': z.strictObject({
    name: z.string().trim().max(64).nullable(),
    request: z.string().trim().min(1).max(4000),
    current: z.string().max(200_000).nullable(),
  }),
  'skills:draftStatus': z.strictObject({ chatId: id }),
  'skills:draftEnd': z.strictObject({ chatId: id }),
  ...ZESTSSH_IPC_SCHEMAS,
  'usage:report': none,
  'usage:modelPerformance': none,
  'driveArchive:run': z.union([
    z.strictObject({ action: z.enum(['list', 'enable', 'disable', 'archive']) }),
    z.strictObject({
      action: z.enum(['verify', 'restore']),
      archiveId: z.string().regex(/^[a-z0-9][a-z0-9._-]{0,79}$/),
    }),
  ]),
  /** accountId: a Claude account's id; none or null for the default one. */
  'usage:plan': z.strictObject({ refresh: z.boolean(), accountId: z.string().max(80).nullable().optional() }),
  'usage:summary': z.strictObject({ accountId: z.string().max(80).nullable().optional() }).optional(),
  'usage:account': z.strictObject({ accountId: z.string().max(80).nullable().optional() }),
  'usage:accountCached': z.strictObject({ accountId: z.string().max(80).nullable().optional() }),
  'tasks:list': none,
  'tasks:stop': z.strictObject({ chatId: id, taskId: z.string().min(1).max(200).optional() }),
  'tasks:clearFinished': none,
  'tasks:chat': z.strictObject({ chatId: id }),
  'tasks:detail': z.strictObject({ chatId: id, taskId: z.string().min(1).max(200) }),
  'git:status': z.strictObject({ chatId: id }),
  'git:startHistory': z.strictObject({ chatId: id }),
  'git:diffStat': z.strictObject({ chatId: id }),
  'git:projectDiffStat': z.strictObject({ projectId: id }),
  'git:diff': z.strictObject({ chatId: id, path: relPath }),
  'git:phoneChanges': z.strictObject({ chatId: id }),
  'git:phoneDiff': z.strictObject({ chatId: id, path: relPath }),
  'git:stage': z.strictObject({ chatId: id, paths: z.array(relPath).min(1).max(1000), stage: z.boolean() }),
  'git:discard': z.strictObject({ chatId: id, path: relPath }),
  'git:commit': z.strictObject({
    chatId: id,
    message: z.string().trim().min(1).max(10_000),
    all: z.boolean(),
    paths: z.array(relPath).min(1).max(5000).optional(),
  }),
  'git:draftMessage': z.strictObject({ chatId: id }),
  'git:mergeBack': z.strictObject({ chatId: id }),
  'git:copyFiles': z.strictObject({ chatId: id }),
  'git:discardCopy': z.strictObject({ chatId: id }),
  'git:checkpoints': z.strictObject({ chatId: id }),
  'git:restorePoint': z.strictObject({ chatId: id, id }),
  'git:pullRequest': z.strictObject({ chatId: id }),
  'git:openPullRequest': z.strictObject({
    chatId: id,
    repo: z.string().min(3).max(200),
    // One line, and short enough for GitHub and for Windows' command line.
    title: z
      .string()
      .trim()
      .min(1)
      .max(250)
      .refine((s) => !/[\r\n]/.test(s), { message: 'one line' }),
    body: z.string().max(20_000),
    draft: z.boolean(),
  }),
  'git:pushBranch': z.strictObject({ chatId: id, repo: z.string().min(3).max(200) }),
  'git:draftPullRequest': z.strictObject({ chatId: id }),
  'git:pullRequestFeedback': z.strictObject({
    chatId: id,
    checks: z.array(z.string().min(1).max(200)).max(100),
    comments: z.array(z.string().min(1).max(200)).max(500),
  }),
  'files:list': z.strictObject({ chatId: id }),
  // Paths only ever come from the preload, read off real dropped or picked files.
  'attachments:addPaths': z.strictObject({
    chatId: id,
    paths: z.array(z.string().min(3).max(1000)).min(1).max(MAX_MESSAGE_FILES),
  }),
  'attachments:addData': z.strictObject({
    chatId: id,
    name: z.string().trim().min(1).max(200),
    data: z.instanceof(Uint8Array).refine((d) => d.byteLength > 0 && d.byteLength <= 20 * 1024 * 1024, {
      message: 'empty or over 20 MB',
    }),
    /** A pasted screenshot: kept in temp\ and deleted after a week, not filed with the chat's files. */
    temp: z.boolean().optional(),
  }),
  'attachments:pick': z.strictObject({ chatId: id }),
  'attachments:snipScreen': z.strictObject({ chatId: id, token: z.string().min(1).max(100) }),
  'attachments:cancelSnip': z.strictObject({ token: z.string().min(1).max(100) }),
  'attachments:unsent': z.strictObject({ chatId: id, ids: z.array(id).max(MAX_MESSAGE_FILES) }),
  'attachments:remove': z.strictObject({ id }),
  'preview:page': z.strictObject({ html: z.string().max(1024 * 1024) }),
  'chatFiles:list': z.strictObject({ chatId: id }),
  'chatFiles:preview': z.strictObject({ chatId: id, path: fileRef }),
  'chatFiles:bytes': z.strictObject({
    chatId: id,
    path: chatPath,
    max: z
      .number()
      .int()
      .min(1)
      .max(256 * 1024 * 1024),
  }),
  'chatFiles:workspaceList': z.strictObject({
    chatId: id,
    dir: z.string().max(500).optional(),
    query: z.string().max(120).optional(),
  }),
  'chatFiles:workspacePreview': z.strictObject({ chatId: id, path: z.string().trim().min(1).max(600) }),
  'chatFiles:workspaceBytes': z.strictObject({
    chatId: id,
    path: z.string().trim().min(1).max(600),
    max: z
      .number()
      .int()
      .min(1)
      .max(256 * 1024 * 1024),
  }),
  'chatFiles:open': z.strictObject({ chatId: id, path: fileRef, browser: z.boolean().optional() }),
  'chatFiles:reveal': z.strictObject({ chatId: id, path: fileRef.optional() }),
  'chatFiles:saveAs': z.strictObject({ chatId: id, path: fileRef }),
  'voice:get': none,
  'voice:set': z.strictObject({
    connectionId: uuid.nullable(),
    model: z
      .string()
      .trim()
      .min(1)
      .max(80)
      .regex(/^[\w.:/-]+$/),
    words: z.string().max(4000),
    engine: z.enum(['local', 'connection']).optional(),
  }),
  // A connection's own, smaller limit is checked where it is sent (electron/voice/transcribe.ts).
  'voice:transcribe': z.strictObject({
    engine: z.enum(['local', 'connection']),
    data: z.instanceof(Uint8Array).refine((d) => d.byteLength > 0 && d.byteLength <= MAX_WAV_BYTES, {
      message: 'empty or over 30 MB',
    }),
    mime: z.enum(VOICE_MIME),
    runId: uuid,
  }),
  'voice:stop': z.strictObject({ runId: uuid }),
  'voice:download': none,
  'voice:cancelDownload': none,
  'voice:removeModel': none,
  'freeAi:look': none,
  'freeAi:get': z.strictObject({ size: z.enum(FREE_AI_SIZES) }),
  'freeAi:pause': none,
  'freeAi:resume': none,
  'freeAi:cancel': none,
  'freeAi:remove': z.strictObject({ size: z.enum(FREE_AI_SIZES) }),
  'freeAi:checkNewer': none,
  'freeAi:update': none,
  'freeAi:openPage': none,
  'firstStart:get': none,
  'firstStart:save': z.strictObject({
    done: z.boolean().optional(),
    step: z
      .enum(['welcome', 'practice', 'ai', 'signing', 'download', 'failed', 'signin', 'safety', 'ready'])
      .optional(),
    ai: z.enum(['claude', 'codex', 'gemini', 'free', 'key']).optional(),
    mode: z.enum(['default', 'acceptEdits', 'plan', 'auto', 'fullAuto']).optional(),
    goal: z.string().max(4000).optional(),
    profileId: z.string().max(200).optional(),
    helloAnswer: z.string().max(2000).nullable().optional(),
    helloUntested: z.boolean().optional(),
    alreadySignedIn: z.boolean().optional(),
    practiceStage: z.number().int().min(0).max(4).optional(),
    failure: z
      .strictObject({
        title: z.string().max(200),
        text: z.string().max(1000),
        button: z.string().max(120),
        step: z.string().max(40),
        cause: z.string().max(40).optional(),
      })
      .nullable()
      .optional(),
  }),
  'practice:prepare': none,
  'practice:apply': none,
  'practice:undo': none,
  'practice:cleanup': none,
  'chatFiles:saveSnippet': z.strictObject({
    chatId: id,
    lang: z
      .string()
      .max(40)
      .regex(/^[A-Za-z0-9+#._-]*$/)
      .optional(),
    text: z.string().min(1).max(2_000_000),
  }),
  'chatFiles:moveToLibrary': z.strictObject({ chatId: id, path: chatPath }),
  'chatFiles:openInObsidian': z.strictObject({
    chatId: id,
    path: chatPath.optional(),
    note: z.enum(['transcript', 'notes']).optional(),
  }),
  'chatFiles:linked': z.strictObject({ chatId: id }),
  'vault:info': none,
  'vault:cleanupInfo': none,
  'vault:setCleanup': z.strictObject({ enabled: z.boolean() }),
  'vault:cleanupNow': none,
  'vault:undoCleanup': none,
  'vault:search': z.strictObject({ query: z.string().trim().min(1).max(500), projectId: id.optional() }),
  'vault:read': z.strictObject({ path: vaultPath }),
  'vault:source': z.strictObject({ path: vaultPath }),
  'vault:save': z.strictObject({ path: vaultPath, text: z.string().max(200_000) }),
  'vault:openInObsidian': z.strictObject({ path: vaultPath }),
  'vault:reveal': z.strictObject({ path: vaultPath }),
  'vault:openClaude': z.strictObject({ path: vaultPath }),
  'vault:editMemory': z.strictObject({ file: z.enum(['about-me', 'rules']) }),
  'vault:openSkillsFolder': none,
  'vault:importClaudeExport': none,
  'research:importGemini': z.strictObject({
    chatId: id,
    title: z.string().trim().min(1).max(200),
    report: z
      .string()
      .max(900000)
      .refine(
        (s) =>
          !!s.trim() &&
          !/^https?:\/\/\S+$/i.test(s.trim()) &&
          !s.includes('[Nightport continuation') &&
          !s.includes('The page goes on: this is where read stops.'),
      ),
  }),
  'research:brief': z.strictObject({ chatId: id, question }),
  'research:open': z.strictObject({ chatId: id, question }),
  'search:query': z.strictObject({
    query: z.string().trim().min(1).max(500),
    projectId: id.optional(),
    chatId: id.optional(),
    provider: z.enum(PROVIDER_IDS).optional(),
    author: z.enum(AUTHORS).optional(),
    since: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .optional(),
    where: z.enum(['starred', 'archived']).optional(),
  }),
  'search:files': z.strictObject({ query: z.string().trim().min(1).max(500), projectId: id.optional() }),
  'notes:list': z.strictObject({ status: z.enum(['pending', 'approved', 'rejected']).optional() }),
  'notes:decide': z.strictObject({ id, approve: z.boolean(), everyProject: z.boolean().optional() }),
  'notes:add': z.strictObject({ projectId: id.optional(), text: z.string().trim().min(1).max(2000) }),
  'data:exportChat': z.strictObject({ chatId: id }),
  'backup:status': none,
  'backup:make': none,
  'backup:choose': none,
  'backup:putBack': z.strictObject({ id: z.uuid(), stopWork: z.boolean().optional() }),
  'backup:work': none,
  'backup:forget': none,
  'backup:seen': none,
  'data:storage': none,
  'data:cleanCopy': z.strictObject({ chatId: id }),
  'settings:get': none,
  'recording:get': none,
  'recording:set': z.strictObject({ on: z.boolean().optional(), level: z.enum(['strict', 'layout']).optional() }),
  'profile:get': none,
  'profile:setName': z.strictObject({
    name: z
      .string()
      .trim()
      .min(1)
      .max(40)
      .regex(/^[^\u0000-\u001f<>]+$/, 'letters, numbers and spaces'),
  }),
  'profile:choosePicture': none,
  'profile:removePicture': none,
  'images:settings': none,
  'images:geminiModels': none,
  'images:setGeminiModel': z.strictObject({ model: z.string().regex(/^[a-z0-9][a-z0-9.-]{2,79}$/) }),
  'images:setDailyLimit': z.strictObject({ limit: z.number().int().min(0).max(500) }),
  'images:chooseComfyFolder': none,
  'images:chooseWorkflow': none,
  'images:useBuiltInWorkflow': none,
  'images:stopComfy': none,
  'settings:setDenyRules': z.strictObject({ rules: z.array(z.string().max(400)).max(500) }),
  'settings:setAlwaysAllowedFiles': z.strictObject({ files: z.array(z.string().max(4096)).max(500) }),
  'settings:setDefaults': z.strictObject({
    provider: z.enum(PROVIDER_IDS),
    model: modelName.nullable(),
    effort: z.enum(EFFORT_LEVELS).nullable(),
  }),
  'settings:setProjectProfile': z.strictObject({
    projectId: id,
    profileId: z.enum(PROJECT_PROFILE_IDS).nullable(),
  }),
  'settings:setSimpleView': z.strictObject({ enabled: z.boolean() }),
  'settings:setNewChatMode': z.strictObject({ mode: z.enum(['default', 'acceptEdits', 'plan', 'auto']) }),
  'settings:setNotices': z.strictObject({ needsMe: z.boolean(), finished: z.boolean() }),
  'settings:setWhenPlanEmpty': z.strictObject({ value: z.enum(['ask', 'wait']) }),
  'settings:setToolEventLog': z.strictObject({ enabled: z.boolean() }),
  'settings:setApiKey': z.strictObject({
    name: z.enum(['tier2', 'router', 'lab', 'gemini']),
    key: z
      .string()
      .trim()
      .min(20)
      .max(400)
      .regex(/^[!-~]+$/, 'printable, no spaces')
      .nullable(),
  }),
  'settings:setVaultExcluded': z.strictObject({ folders: z.array(z.string().trim().min(1).max(400)).max(60) }),
  'settings:chooseVaultExcluded': none,
  'settings:setTier2Cap': z.strictObject({ usd: z.number().min(0).max(100_000).nullable() }),
  'mcp:list': none,
  'mcp:save': mcpSave,
  'mcp:probe': mcpSave,
  'mcp:oauthSignIn': z.strictObject({
    server: mcpSave.shape.server,
    replacing: mcpServerName.nullable().optional(),
    save: z.boolean().optional(),
  }),
  'mcp:oauthSignOut': z.strictObject({ name: mcpServerName }),
  'mcp:registrySearch': z.strictObject({ query: z.string().trim().min(1).max(120) }),
  'mcp:remove': z.strictObject({ name: mcpServerName }),
  'mcp:setEnabled': z.strictObject({ name: mcpServerName, enabled: z.boolean() }),
  'mcp:test': z.strictObject({ name: mcpServerName }),
  'mcp:setLabForClaude': z.strictObject({ enabled: z.boolean() }),
  'lab:tools': none,
  'providers:status': lookAgain,
  'providers:models': z.strictObject({ provider: z.enum(PROVIDER_IDS) }),
  'providers:limits': z.strictObject({
    provider: z.enum(PROVIDER_IDS),
    accountId: z.string().max(80).nullable().optional(),
    refresh: z.boolean().optional(),
  }),
  'providers:ask': z.strictObject({
    chatId: id,
    provider: z.enum(PROVIDER_IDS),
    mode: z.enum(['review', 'ask']),
    question: z.string().trim().max(4000).optional(),
  }),
  'claude:models': none,
  'claude:sessions': z.strictObject({ projectId: id }),
  'claude:importSession': z.strictObject({ projectId: id, sessionId: uuid }),
  'remote:status': none,
  'remote:setEnabled': z.strictObject({ enabled: z.boolean() }),
  'remote:setListen': z.strictObject({ listen: z.ipv4().nullable() }),
  'remote:setProxy': z.strictObject({ proxy: z.string().max(300).nullable() }),
  'remote:pair': z.strictObject({ name: z.string().trim().min(1).max(60) }),
  'remote:revoke': z.strictObject({ id: z.string().regex(/^[0-9a-f]{12}$/) }),
  'browser:status': none,
  'browser:setEnabled': z.strictObject({ enabled: z.boolean() }),
  'browser:pairingCode': none,
  'browser:resetPairing': none,
  'browser:setSites': z.strictObject({ sites: z.array(z.string().max(300)).max(100) }),
  'browser:showExtension': none,
  'browser:extensionFolder': none,
  'browser:pickElement': none,
  'running:find': z.strictObject({ chatId: id, said: z.array(z.string().max(2000)).max(40) }),
  'running:show': z.strictObject({
    chatId: id,
    what: z.union([z.strictObject({ url: z.string().trim().min(1).max(2000) }), z.strictObject({ file: relPath })]),
    size: z.enum(['phone', 'computer']),
  }),
  'running:place': z.strictObject({
    chatId: id,
    size: z.enum(['phone', 'computer']),
    bounds: z
      .strictObject({
        x: z.number().int().min(-20_000).max(20_000),
        y: z.number().int().min(-20_000).max(20_000),
        width: z.number().int().min(0).max(20_000),
        height: z.number().int().min(0).max(20_000),
        radius: z.number().int().min(0).max(100),
      })
      .nullable(),
  }),
  'running:cover': z.strictObject({ chatId: id, covered: z.boolean() }),
  'running:again': z.strictObject({ chatId: id }),
  'running:enter': z.strictObject({ chatId: id }),
  'running:pick': z.strictObject({ chatId: id }),
  'running:stopPick': z.strictObject({ chatId: id }),
  'running:picture': z.strictObject({ chatId: id }),
  'running:openOutside': z.strictObject({ chatId: id, url: z.string().min(1).max(2000) }),
  'running:close': z.strictObject({ chatId: id }),
  'link:status': none,
  'link:setEnabled': z.strictObject({ enabled: z.boolean() }),
  'link:setListen': z.strictObject({ listen: z.union([z.ipv4(), z.literal('all')]).nullable() }),
  'link:usePort': none,
  'link:pair': none,
  'link:answerTyped': z.strictObject({ id: z.string().regex(/^[0-9a-f]{32}$/), yes: z.boolean() }),
  'link:hideTyped': none,
  'link:revoke': z.strictObject({ id: z.string().regex(/^[0-9a-f]{12}$/) }),
  'link:setApproveRemote': z.strictObject({ id: z.string().regex(/^[0-9a-f]{12}$/), on: z.boolean() }),
  'link:relay': none,
  'link:setRelay': z.strictObject({ on: z.boolean() }),
  'computers:status': none,
  'computers:setSharing': z.strictObject({ on: z.boolean() }),
  'computers:invite': none,
  'computers:cancelInvite': none,
  'computers:approve': z.strictObject({ id: z.string().regex(/^[0-9a-f]{12}$/) }),
  'computers:refuse': z.strictObject({ id: z.string().regex(/^[0-9a-f]{12}$/) }),
  'computers:removeReader': z.strictObject({ id: z.string().regex(/^[0-9a-f]{12}$/) }),
  'computers:follow': z.strictObject({ link: z.string().min(1).max(2000) }),
  'computers:unfollow': z.strictObject({ id: z.string().regex(/^[0-9a-f]{12}$/) }),
  'computers:refresh': z.strictObject({ id: z.string().regex(/^[0-9a-f]{12}$/) }),
  'account:status': none,
  'account:signIn': none,
  'account:cancelSignIn': none,
  'account:signOut': none,
  // Connections, model profiles and crews (docs/contracts.md, section 1). Values are checked again
  // in electron/store/profiles.ts; these only bound their size.
  'app:edition': none,
  'update:status': none,
  'update:check': none,
  'update:install': z.strictObject({ stopWork: z.boolean().optional() }),
  'update:work': none,
  'update:setAtQuit': z.strictObject({ on: z.boolean() }),
  // Signing in to an AI, the hello and adding a key (electron/sign-in): one way, for the first start and Settings.
  'aiSignIn:ready': lookAgain,
  'aiSignIn:start': z.strictObject({
    ai: z.enum(SIGN_IN_AIS),
    account: accountId.nullable().optional(),
    again: z.boolean().optional(),
  }),
  'aiSignIn:status': whichAi,
  'aiSignIn:openAgain': whichAi,
  'aiSignIn:copyLink': whichAi,
  'aiSignIn:giveCode': z.strictObject({ ai: z.enum(SIGN_IN_AIS), code: z.string().min(1).max(4000) }),
  'aiSignIn:check': whichAi,
  'aiSignIn:cancel': whichAi,
  'aiSignIn:openPage': whichAi,
  'aiSignIn:hello': z.union([
    z.strictObject({ ai: z.enum(SIGN_IN_AIS), account: accountId.nullable().optional() }),
    z.strictObject({ profile: uuidId }),
    z.strictObject({ freeAi: z.literal(true) }),
  ]),
  'aiSignIn:addKey': z.strictObject({
    key: z.string().max(4000),
    kind: z.enum(['anthropic', 'openai', 'gemini', 'openai-compatible']).optional(),
    baseUrl: z.string().max(500).nullable().optional(),
    label: z.string().max(200).optional(),
    untested: z.boolean().optional(),
    replaces: uuidId.optional(),
  }),
  'connections:list': none,
  'connections:add': z.strictObject({
    kind: z.string().max(40),
    label: z.string().max(200),
    baseUrl: z.string().max(500).nullable().optional(),
    key: z.string().max(1000).nullable().optional(),
  }),
  'connections:update': z.strictObject({
    id: uuidId,
    kind: z.string().max(40).optional(),
    label: z.string().max(200).optional(),
    baseUrl: z.string().max(500).nullable().optional(),
    key: z.string().max(1000).nullable().optional(),
  }),
  'connections:remove': z.strictObject({ id: uuidId, profiles: z.array(uuidId).max(500).optional() }),
  'connections:check': z.strictObject({ id: uuidId }),
  'connections:models': z.strictObject({ id: uuidId }),
  'profiles:list': none,
  'profiles:forNewChats': none,
  'profiles:setForNewChats': z.strictObject({ id: uuidId.nullable() }),
  'profiles:add': profileInput,
  'profiles:update': profileInput.extend({ id: uuidId }),
  'profiles:remove': z.strictObject({ id: uuidId }),
  'profiles:reorder': z.strictObject({ ids: z.array(uuidId).max(500) }),
  'versions:list': none,
  'versions:add': versionInput,
  'versions:update': versionInput.extend({ id: uuidId }),
  'versions:remove': z.strictObject({ id: uuidId }),
  'versions:reorder': z.strictObject({ ids: z.array(uuidId).max(500) }),
  'crews:list': none,
  'crews:save': z.strictObject({
    id: uuidId.optional(),
    name: z.string().max(200),
    profileIds: z.array(uuidId).max(8),
    roles: z
      .record(
        uuidId,
        z.strictObject({
          name: z.string().max(40),
          instruction: z.string().max(600),
        }),
      )
      .optional(),
    leadProfileId: uuidId.nullable().optional(),
    createdAt: z.number().optional(),
  }),
  'crews:remove': z.strictObject({ id: uuidId }),
  'undo:copying': none,
  'undo:startWithout': z.strictObject({ id }),
  'undo:messages': z.strictObject({ chatId: id }),
  'undo:files': z.strictObject({ chatId: id, turn: id }),
  'undo:answer': z.strictObject({ chatId: id, messageId: id }),
  'undo:lines': z.strictObject({ chatId: id, messageId: id, file: z.string().min(1).max(40_000) }),
  'undo:turns': z.strictObject({ chatId: id, limit: z.number().int().min(1).max(500).optional() }),
  'undo:plan': z.strictObject({ chatId: id, turn: id }),
  'undo:planTo': z.strictObject({ chatId: id, turn: id }),
  'undo:beyond': z.strictObject({ chatId: id, turn: id }),
  'undo:undo': z.strictObject({ chatId: id, turn: id, also: undoFiles, only: undoFiles }),
  'undo:undoTo': z.strictObject({ chatId: id, turn: id, also: undoFiles }),
  'undo:bringBack': z.strictObject({ chatId: id, undo: id, also: undoFiles }),
  'undo:finish': z.strictObject({ chatId: id, undo: id, also: undoFiles }),
  'undo:canUndo': z.strictObject({ chatId: id, requestId }),
  'undo:notKept': z.strictObject({ chatId: id }),
  'undo:phoneList': z.strictObject({ chatId: id }),
  'undo:phonePlan': z.strictObject({ chatId: id, turn: id }),
  'undo:phoneUndo': z.strictObject({
    chatId: id,
    how: z.enum(['undoTo', 'bringBack', 'finish']),
    turn: id,
    seen: z.string().regex(/^[0-9a-f]{64}$/),
    also: z.array(z.string().regex(/^\d{1,7}$/)).max(200),
  }),
  'undo:promise': z.strictObject({ chatId: id }),
  'undo:space': none,
  'undo:setLimits': z.strictObject({ days: z.number().int().min(1).max(3650), gb: z.number().int().min(1).max(1000) }),
  'undo:forget': z.strictObject({ projectId: id.nullable().or(z.literal('all')) }),
  'undo:freeBig': none,
  'locks:list': none,
  'locks:get': z.strictObject({ resource: z.string().trim().min(1).max(40) }),
  'locks:forceRelease': z.strictObject({
    resource: z.string().trim().min(1).max(40),
    reason: z.string().max(200).optional(),
  }),
  'artworkVault:listPacks': none,
  'artworkVault:pickPack': none,
  'artworkVault:installPack': z.strictObject({ zipPath: z.string().trim().min(1).max(1024) }),
  'artworkVault:removePack': z.strictObject({ packId: z.string().trim().min(1).max(120) }),
  'artworkVault:facets': none,
  'artworkVault:search': z
    .strictObject({
      query: z.string().max(200).optional(),
      category: z.string().max(80).optional(),
      style: z.string().max(80).optional(),
      tier: z.enum(['low_poly', 'mid_poly', 'high_poly', 'rigged_character', 'pbr_material', 'audio']).optional(),
      riggedOnly: z.boolean().optional(),
      packId: z.string().max(120).optional(),
      maxTriangles: z.number().int().min(0).max(20_000).optional(),
      limit: z.number().int().min(1).max(500).optional(),
    })
    .optional(),
  'artworkVault:thumbnail': z.strictObject({ assetId: z.string().trim().min(1).max(240) }),
  'artworkVault:modelData': z.strictObject({ assetId: z.string().trim().min(1).max(240) }),
  'artworkVault:stageToGame': z.strictObject({
    assetId: z.string().trim().min(1).max(240),
    gameId: z.string().trim().min(1).max(120),
  }),
  'createStudio:providers': none,
  'createStudio:setProviderKey': z.strictObject({
    provider: z.enum(['meshy', 'tripo3d', 'elevenlabs']),
    apiKey: z.string().max(1000).nullable(),
  }),
  'createStudio:getSpendCap': z.strictObject({ scope: z.string().trim().min(1).max(140) }),
  'createStudio:setSpendCap': z.strictObject({
    scope: z.string().trim().min(1).max(140),
    maxUsd: z.number().finite().min(0).max(10_000),
  }),
  'createStudio:listJobs': z.strictObject({ limit: z.number().int().min(1).max(200).optional() }).optional(),
  'createStudio:requestJob': z.strictObject({
    gameId: z.string().trim().min(1).max(120).nullable().optional(),
    provider: z.enum(['meshy', 'tripo3d', 'elevenlabs']),
    assetKind: z.enum(['3d_model', 'sfx']),
    prompt: z.string().trim().min(1).max(2000),
    polyTier: z.enum(['low_poly', 'mid_poly', 'high_poly']).optional(),
  }),
  'createStudio:approveJob': z.strictObject({
    jobId: z.string().trim().min(1).max(120),
  }),
  'createStudio:denyJob': z.strictObject({ jobId: z.string().trim().min(1).max(120) }),
  'createStudio:makePicture': z.strictObject({
    projectId: id,
    prompt: z.string().trim().min(1).max(4000),
    maker: z.enum(['gemini', 'local']),
  }),
  'android:status': none,
  'android:refresh': none,
  'android:startEmulator': z.strictObject({
    avd: z.string().trim().min(1).max(100),
    visible: z.boolean().optional(),
    coldBoot: z.boolean().optional(),
    gpu: z.enum(['host', 'auto', 'swiftshader_indirect']).optional(),
  }),
  'android:stopEmulator': z.strictObject({ serial: z.string().trim().min(1).max(100) }),
  'android:startStream': z.strictObject({ serial: z.string().trim().min(1).max(100).optional() }),
  'android:stopStream': none,
  'android:touch': z.strictObject({
    serial: z.string().trim().min(1).max(100).optional(),
    action: z.enum(['down', 'move', 'up']),
    x: z.number().finite().min(0).max(10000),
    y: z.number().finite().min(0).max(10000),
  }),
  'android:swipe': z.strictObject({
    serial: z.string().trim().min(1).max(100).optional(),
    x1: z.number().finite().min(0).max(10000),
    y1: z.number().finite().min(0).max(10000),
    x2: z.number().finite().min(0).max(10000),
    y2: z.number().finite().min(0).max(10000),
    durationMs: z.number().int().min(50).max(3000).optional(),
  }),
  'android:key': z.strictObject({
    serial: z.string().trim().min(1).max(100).optional(),
    key: z.string().trim().min(1).max(40),
  }),
  'android:text': z.strictObject({
    serial: z.string().trim().min(1).max(100).optional(),
    text: z.string().min(1).max(300),
  }),
  'android:rotate': z.strictObject({ serial: z.string().trim().min(1).max(100).optional() }),
  'android:screenshot': z.strictObject({ serial: z.string().trim().min(1).max(100).optional() }),
  'android:attachScreenshot': z.strictObject({
    chatId: id,
    serial: z.string().trim().min(1).max(100).optional(),
  }),
  'android:logcat': z.strictObject({
    serial: z.string().trim().min(1).max(100).optional(),
    level: z.enum(['V', 'D', 'I', 'W', 'E']).optional(),
    filter: z.string().max(200).optional(),
  }),
  'android:clearLogcat': z.strictObject({ serial: z.string().trim().min(1).max(100).optional() }),
  'android:pickApk': none,
  'android:installApk': z.strictObject({
    serial: z.string().trim().min(1).max(100).optional(),
    apkPath: z.string().trim().min(1).max(2000),
  }),
  'android:launchApp': z.strictObject({
    serial: z.string().trim().min(1).max(100).optional(),
    packageName: z.string().trim().min(1).max(200),
    activity: z.string().trim().min(1).max(200).optional(),
  }),
  'android:stopApp': z.strictObject({
    serial: z.string().trim().min(1).max(100).optional(),
    packageName: z.string().trim().min(1).max(200),
  }),
  'android:setBridgeEnabled': z.strictObject({ enabled: z.boolean() }),
  'quickAsk:getSettings': none,
  'quickAsk:setSettings': z.strictObject({
    shortcut: z.string().max(80).optional(),
    defaultMode: z.enum(['overlay', 'chat']).optional(),
  }),
  'quickAsk:open': none,
  'quickAsk:hide': none,
  'quickAsk:targets': none,
  'quickAsk:startCapture': none,
  'quickAsk:paste': none,
  'quickAsk:snipData': none,
  'quickAsk:snipComplete': z.strictObject({
    rect: z
      .strictObject({
        x: z.number().finite(),
        y: z.number().finite(),
        width: z.number().finite(),
        height: z.number().finite(),
      })
      .nullable(),
  }),
  'quickAsk:submit': z.strictObject({
    text: z.string().max(200_000),
    chatId: id.nullable(),
    projectId: id.optional(),
    provider: z.enum(PROVIDER_IDS).optional(),
    profileId: uuidId.nullable().optional(),
    mode: z.enum(['overlay', 'chat']),
    screenshotId: uuidId.nullable().optional(),
  }),
  'graph:watchActivity': none,
  'quickAsk:openChat': z.strictObject({ chatId: id }),
  // Terminals beside a chat (electron/terminal). The window names a shell by its id, never a program or a folder.
  'terminal:shells': none,
  'terminal:list': z.strictObject({ chatId: id }),
  'terminal:open': z.strictObject({
    chatId: id,
    shell: z.string().min(1).max(40).optional(),
    cols: terminalCols,
    rows: terminalRows,
  }),
  'terminal:attach': z.strictObject({ id: uuidId }),
  'terminal:write': z.strictObject({ id: uuidId, data: z.string().min(1).max(1_000_000) }),
  'terminal:resize': z.strictObject({ id: uuidId, cols: terminalCols, rows: terminalRows }),
  'terminal:drawn': z.strictObject({ id: uuidId, chars: z.number().int().min(1).max(10_000_000) }),
  'terminal:close': z.strictObject({ id: uuidId }),
  // Game checks (electron/games). The window names a check by its id, never a program or a folder.
  'games:status': z.strictObject({ projectId: id }),
  'games:running': none,
  'games:log': z.strictObject({ runId: uuidId, check: z.enum(GAME_CHECK_IDS) }),
  'games:words': z.strictObject({ runId: uuidId }),
  'games:run': z.strictObject({
    projectId: id,
    checks: z.array(z.enum(GAME_CHECK_IDS)).min(1).max(GAME_CHECK_IDS.length).optional(),
  }),
  'games:stop': z.strictObject({ runId: uuidId }),
  // What its work has to show (electron/games/proof.ts). A picture is named by its proof and number, never by a file.
  'games:proofs': z.strictObject({ projectId: id }),
  'games:proofWord': z.strictObject({
    id,
    ask: z.number().int().min(1).max(MAX_ASKS),
    holds: z.boolean(),
    why: z.string().max(1000),
  }),
  'games:proofClose': z.strictObject({ id }),
  'games:proofPicture': z.strictObject({ id, ask: z.number().int().min(1).max(MAX_ASKS) }),
  'games:setAuto': z.strictObject({ projectId: id, on: z.boolean() }),
  'games:setTests': z.strictObject({ projectId: id, tests: z.string().trim().max(200) }),
  'games:pickEngine': z.strictObject({ projectId: id }),
  // Roblox support for one project (electron/roblox/ipc.ts). The window sends back the fingerprint of the look it
  // showed, and an id only out of those that look named: never a folder.
  'roblox:state': z.strictObject({ projectId: id }),
  'roblox:look': z.strictObject({ projectId: id, useId: robloxGameId.optional() }),
  'roblox:enable': z.strictObject({
    projectId: id,
    fingerprint: z.string().regex(/^[0-9a-f]{64}$/),
    useId: robloxGameId.optional(),
    choices: z
      .strictObject({
        placeId: z.number().int().positive().nullable().optional(),
        newId: z.boolean().optional(),
      })
      .optional(),
  }),
  'roblox:disable': z.strictObject({ projectId: id }),
  'roblox:knowledge': z.strictObject({ projectId: id }),
  'roblox:addKnowledge': z.strictObject({ projectId: id, fingerprint: z.string().regex(/^[0-9a-f]{64}$/) }),
  // The built-in development knowledge (electron/knowledge). Who may see what is worked out from the project here in the
  // main process: the window can't ask for the Roblox entries, only name a kind of work, a topic or an id.
  'knowledge:map': z.strictObject({ projectId: id.nullable() }),
  'knowledge:topics': z.strictObject({
    projectId: id.nullable(),
    workspace: z.enum(WORKSPACE_IDS),
    topic: knowledgeTopic.optional(),
    offset: z.number().int().min(0).max(100_000).optional(),
  }),
  'knowledge:search': z.strictObject({
    projectId: id.nullable(),
    query: z.string().trim().min(1).max(500),
    workspace: z.enum(WORKSPACE_IDS).optional(),
    limit: z.number().int().min(1).max(10).optional(),
  }),
  'knowledge:read': z.strictObject({
    projectId: id.nullable(),
    // workspace/topic/slug, with #section and @place as an earlier answer gave them.
    ids: z
      .array(z.string().regex(/^[a-z0-9/-]{1,160}(?:#[^\s#@]{1,80})?(?:@\d{1,9})?$/))
      .min(1)
      .max(4),
  }),
  // A game's specialists, design notes and knowledge (electron/games/studio.ts). The window names a change by the id
  // the preview gave it, never a file or a text.
  'verification:preview': z.strictObject({ projectId: id }),
  'verification:run': z.strictObject({
    planId: requestId,
    ids: z
      .array(z.string().min(1).max(512))
      .min(1)
      .max(100)
      .refine((ids) => new Set(ids).size === ids.length),
  }),
  'verification:runs': z.strictObject({ projectId: id }),
  'verification:stop': z.strictObject({ runId: requestId }),
  'verification:dismiss': z.strictObject({ planId: requestId }),
  'gameStudio:statuses': none,
  'gameStudio:status': z.strictObject({ projectId: id }),
  'gameStudio:preview': z.strictObject(studioChoices),
  'gameStudio:apply': z.strictObject({
    ...studioChoices,
    requestId: uuidId,
    changes: z
      .array(z.strictObject({ id: z.string().min(1).max(120), stamp: z.string().regex(/^[0-9a-f]{16}$/) }))
      .min(1)
      .max(1000),
  }),
  'gameStudio:history': z.strictObject({ projectId: id }),
  'gameStudio:rollback': z.strictObject({ projectId: id, runId: uuidId, dry: z.boolean() }),
  'gameStudio:later': z.strictObject({ projectId: id }),
  'quickAsk:sentAs': z.strictObject({ queuedId: id }),
  // Plans and pacing, and the orchestrator (roles, capability matrix, per-project routing and budgets).
  'budgets:tiers': none,
  'budgets:setTier': z.strictObject({
    provider: z.enum(PROVIDER_IDS),
    tierId: z.enum(BUDGET_TIER_IDS),
    monthlyUsdCap: z.number().min(0).max(1_000_000).nullable().optional(),
    probeDeltaTokens: z.number().int().min(0).max(50_000_000_000).optional(),
    estimatedWindowTokens: z.number().int().min(0).max(50_000_000_000).optional(),
  }),
  'budgets:recheck': z.strictObject({ provider: z.enum(PROVIDER_IDS).optional() }),
  'budgets:telemetry': z
    .strictObject({
      gameId: gameId.optional(),
      chatId: id.optional(),
    })
    .optional(),
  'budgets:game': z.strictObject({ gameId }),
  'budgets:setGame': z.strictObject({
    gameId,
    windowKind: z.enum(BUDGET_WINDOWS),
    globalMaxPercent: percent.nullable(),
    perProvider: z.partialRecord(z.enum(PROVIDER_IDS), percent),
    onLimitReached: z.enum(LIMIT_POLICIES),
  }),
  'orchestrator:state': none,
  'orchestrator:saveRole': z.strictObject({
    id: z.string().min(1).max(80).optional(),
    name: z.string().trim().min(1).max(60),
    taskDomain: z.enum(TASK_DOMAINS),
    instruction: z.string().max(1200),
    defaultProvider: z.enum(PROVIDER_IDS).nullable(),
    defaultModel: z.string().max(200).nullable(),
    effort: z.enum(EFFORT_LEVELS).nullable(),
    allowedMcps: z.array(z.string().regex(/^[A-Za-z0-9_-]{1,60}$/)).max(20),
    fallbackChain: z.array(modelRef).max(8),
  }),
  'orchestrator:removeRole': z.strictObject({ id: z.string().min(1).max(80) }),
  'orchestrator:setMatrix': z.strictObject({ taskDomain: z.enum(TASK_DOMAINS), ranking: z.array(modelRef).max(8) }),
  'orchestrator:setCrossReview': z.strictObject({ on: z.boolean() }),
  'orchestrator:preview': z.strictObject({ gameId }),
  'orchestrator:delegate': z.strictObject({
    gameId,
    goal: z.string().trim().min(1).max(8000),
    chatId: id.optional(),
  }),
  'orchestrator:setPaused': z.strictObject({ gameId, paused: z.boolean() }),
  'artworkVault:openShared': none,
  'artworkVault:listProjectAssets': z.strictObject({ projectId: z.union([id, z.literal(0)]).optional() }).optional(),
  /** A picture or sound in a project's assets folder, as a data URL for its card (null: none). */
  'artworkVault:projectMedia': z.strictObject({
    projectId: z.union([id, z.literal(0)]),
    relPath: z.string().min(1).max(400),
  }),
  'artworkVault:assetUses': z.strictObject({
    projectId: z.union([id, z.literal(0)]),
    relPath: z.string().min(1).max(400),
  }),
  'artworkVault:copyToProject': z.strictObject({
    projectId: z.union([id, z.literal(0)]),
    relPath: z.string().min(1).max(400),
    toProjectId: z.union([id, z.literal(0)]),
  }),
  'artworkVault:showInFolder': z.strictObject({
    projectId: z.union([id, z.literal(0)]),
    relPath: z.string().min(1).max(400),
  }),
  // The Official Cloud catalog (electron/assets/catalog.ts), behind CATALOG_LIVE.
  'catalog:status': none,
  'catalog:search': z
    .strictObject({
      query: z.string().max(200).optional(),
      style: z.string().max(60).optional(),
      kind: z.enum(['3d', 'audio']).optional(),
      maxTriangles: z.number().int().min(0).max(1_000_000).optional(),
      riggedOnly: z.boolean().optional(),
      limit: z.number().int().min(1).max(200).optional(),
    })
    .optional(),
  'catalog:add': z.strictObject({
    itemId: z.string().trim().min(1).max(80),
    format: z.enum(['glb', 'fbx', 'ogg', 'wav', 'mp3']),
    projectId: id,
  }),
  'setup:state': none,
  'setup:markDone': z.strictObject({ done: z.boolean().optional() }).optional(),
  // A question from the main process, shown in Nightport's own dialog (electron/ipc/ask.ts).
  'asks:seen': z.strictObject({ id: z.number().int().positive() }),
  'asks:answer': z.strictObject({ id: z.number().int().positive(), ok: z.boolean() }),
  'setup:detectClients': lookAgain,
  'setup:pasteText': z.strictObject({ id: z.enum(['claude', 'codex', 'gemini', 'cursor', 'other']) }),
  'setup:connectClient': z.strictObject({ id: z.enum(['claude', 'codex', 'gemini', 'ollama']) }),
  // Setup another AI proposed through propose_setup, waiting for my OK; and my answer to one.
  'setup:proposals': none,
  'setup:decideProposal': z.strictObject({ id: z.number().int().positive(), approve: z.boolean() }),
  // One task for several models side by side (electron/chat/compare.ts).
  'compare:start': z.strictObject({
    id: z.string().uuid(),
    projectId: id,
    task: z.string().trim().min(1).max(50_000),
    tests: z.boolean().optional(),
    picks: z.array(comparePick).min(2).max(MAX_ATTEMPTS),
  }),
  'compare:add': z.strictObject({ id: z.string().uuid(), pick: comparePick, dispatchId: z.string().uuid() }),
  'compare:list': none,
  'compare:get': z.strictObject({ id: z.string().uuid() }),
  'compare:diff': z.strictObject({ id: z.string().uuid(), chatId: id, path: relPath }),
  'compare:keep': z.strictObject({ id: z.string().uuid(), chatId: id }),
  'compare:archiveRest': z.strictObject({ id: z.string().uuid() }),
  'compare:forget': z.strictObject({ id: z.string().uuid() }),
  'broadcast:start': z.strictObject({
    dispatchId: z.string().uuid(),
    chatIds: z.array(id).min(1).max(25),
    text: z.string().trim().min(1).max(50_000),
  }),
  'broadcast:get': z.strictObject({ dispatchId: z.string().uuid() }),
  'broadcast:list': none,
  'broadcast:stop': z.strictObject({ dispatchId: z.string().uuid() }),
  'broadcast:retry': z.strictObject({
    dispatchId: z.string().uuid(),
    chatId: id,
    attempt: z.number().int().min(1).max(100),
  }),
} as const;

export type Channel = keyof typeof contract;
export type Input<C extends Channel> = z.output<(typeof contract)[C]>;

export function parseInput<C extends Channel>(channel: C, raw: unknown) {
  return contract[channel].safeParse(raw);
}

export function describeIssues(error: z.ZodError): string[] {
  return error.issues.map((i) => `${i.path.join('.') || '(input)'}: ${i.message}`);
}

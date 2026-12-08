import { z } from 'zod';
import {
  AUTHORS,
  CHAT_ROLES,
  EFFORT_LEVELS,
  HANDOFF_STATUSES,
  HUDDLE_TEXT_MAX,
  PERMISSION_MODES,
  PROVIDER_IDS,
  TIER_PROVIDERS,
  TIER_ROLES,
} from '../shared/types';
import { MCP_NAME, MCP_TRANSPORTS } from '../shared/mcp';
import { MAX_AUDIO_BYTES, VOICE_MIME } from '../shared/voice';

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
  order: z.number().int().optional(),
});
/** A Claude account's id: lowercase letters, digits and dashes. */
const accountId = z.string().regex(/^[a-z0-9-]{1,30}$/);
const title = z.string().trim().min(1).max(200);
const folderName = z.string().trim().min(1).max(80);
const none = z.undefined();
const uuid = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);
const requestId = z.string().min(1).max(200);
const modelName = z
  .string()
  .trim()
  .min(1)
  .max(200)
  .regex(/^[A-Za-z0-9._:\-[\]]+$/);
/** A path inside a chat folder, like artifacts/notes.md. The main process checks it stays inside. */
const chatPath = z
  .string()
  .min(1)
  .max(500)
  .regex(/^(files|artifacts|logs|temp)[\\/]/);
/** A file the viewer may show: in the chat's folder (relative), or absolute (main checks where). */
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

export const contract = {
  'app:info': none,
  'app:openDataFolder': none,
  /** claude.ai's usage page, from Account & Usage: one fixed address, so no link prompt. */
  'app:openClaudeUsage': none,
  /** A text box's right-click menu: done by the window, so the page never reads the clipboard. */
  'app:edit': z.strictObject({ action: z.enum(['undo', 'cut', 'copy', 'paste', 'selectAll']) }),
  'app:openFolder': none,
  'projects:list': none,
  'projects:pickFolder': none,
  'projects:add': z.strictObject({ path: z.string().min(1).max(1024) }),
  'projects:remove': z.strictObject({ id }),
  'projects:move': z.strictObject({ id, folderId: id.nullable(), beforeId: id.nullable() }),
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
  'projectFolders:move': z.strictObject({ id, beforeId: id.nullable() }),
  'chats:list': z.strictObject({ projectId: id }),
  'chats:setStarred': z.strictObject({ id, starred: z.boolean() }),
  'chats:openIn': z.strictObject({ chatId: id, where: z.enum(['terminal', 'explorer']) }),
  'chats:commands': z.strictObject({ chatId: id }),
  /** A file a step read or wrote: opened (or shown in its folder), if it's in the chat's project or folder. */
  'chats:openLink': z.strictObject({ chatId: id, target: z.string().min(1).max(2000) }),
  'chats:openPath': z.strictObject({ chatId: id, path: z.string().min(1).max(1000), reveal: z.boolean().optional() }),
  'chats:markOpened': z.strictObject({ id }),
  'chats:setListFolder': z.strictObject({ chatId: id, folderId: id.nullable() }),
  'chats:place': z.strictObject({ chatId: id, folderId: id.nullable(), beforeId: id.nullable() }),
  'chats:retarget': z.strictObject({
    chatId: id,
    projectId: id.optional(),
    provider: z.enum(PROVIDER_IDS).optional(),
    claudeAccount: z.string().max(80).nullable().optional(),
  }),
  'chats:pinned': none,
  'chats:activity': none,
  'chats:create': z.strictObject({
    projectId: id,
    title: title.optional(),
    provider: z.enum(PROVIDER_IDS).optional(),
    worktree: z.boolean().optional(),
    claudeAccount: accountId.optional(),
    /** A model-profile chat: the provider is then 'api'. */
    profileId: uuidId.optional(),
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
  'claudeAccounts:signIn': z.strictObject({ id: accountId }),
  'claudeAccounts:setHelper': z.strictObject({ id: accountId }),
  'chats:archiveCheck': z.strictObject({ id }),
  'chats:rename': z.strictObject({ id, title }),
  'chats:archive': z.strictObject({ id }),
  'chats:archived': none,
  'chats:restore': z.strictObject({ id }),
  'chats:deleteForever': z.strictObject({ id }),
  'chats:discardIfEmpty': z.strictObject({ id }),
  'chats:snapshot': z.strictObject({ chatId: id }),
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
    attachmentIds: z.array(id).max(10).optional(),
  }),
  // Send now: stop the turn that's running, then send this at once (same rules as chats:send).
  'chats:sendNow': z.strictObject({
    chatId: id,
    text: z
      .string()
      .max(200_000)
      .refine((s) => s.trim().length > 0, { message: 'empty' }),
    attachmentIds: z.array(id).max(10).optional(),
  }),
  'chats:editResend': z.strictObject({ chatId: id, messageId: id, text: z.string().trim().min(1).max(200_000) }),
  'chats:retry': z.strictObject({ chatId: id }),
  'chats:queueEdit': z.strictObject({ id, text: z.string().trim().min(1).max(100_000) }),
  'chats:queueRemove': z.strictObject({ id }),
  'chats:queueSendNow': z.strictObject({ id }),
  'chats:queueSendNext': z.strictObject({ chatId: id }),
  'chats:interrupt': z.strictObject({ chatId: id }),
  'chats:answerPermission': z.strictObject({
    chatId: id,
    requestId,
    allow: z.boolean(),
    message: z.string().max(2000).optional(),
    remember: z.boolean().optional(),
    always: z.boolean().optional(),
  }),
  'chats:setOptions': z.strictObject({
    chatId: id,
    model: modelName.nullable().optional(),
    effort: z.enum(EFFORT_LEVELS).nullable().optional(),
    permissionMode: z.enum(PERMISSION_MODES).optional(),
    allowEdits: z.boolean().optional(),
  }),
  'chats:rewind': z.strictObject({ chatId: id, messageId: id, dryRun: z.boolean() }),
  'chats:setPaused': z.strictObject({ chatId: id, paused: z.boolean() }),
  'chats:sendHeld': z.strictObject({ chatId: id }),
  'chats:setRole': z.strictObject({ chatId: id, role: z.enum(CHAT_ROLES).nullable() }),
  'routes:change': z.strictObject({ eventId: id, tier: z.union([z.literal(1), z.literal(2), z.literal(3)]) }),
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
    attachments: z.record(z.string().regex(/^\d+$/), z.array(id).max(20)).optional(),
    /** Talk it through, or plan only and then each one works on its part. */
    mode: z.enum(['talk', 'plan']).optional(),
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
          }),
          z.strictObject({ provider: z.literal('api'), profileId: uuidId }),
        ]),
      )
      .min(1)
      .max(7),
    attachments: z.array(id).max(20).optional(),
    mode: z.enum(['talk', 'plan']).optional(),
  }),
  'huddle:say': z.strictObject({
    id,
    text: z.string().trim().min(1).max(HUDDLE_TEXT_MAX),
    attachments: z.record(z.string().regex(/^\d+$/), z.array(id).max(20)).optional(),
  }),
  'huddle:continue': z.strictObject({
    id,
    text: z.string().trim().min(1).max(HUDDLE_TEXT_MAX),
    attachments: z.record(z.string().regex(/^\d+$/), z.array(id).max(20)).optional(),
  }),
  'huddle:stop': z.strictObject({ id }),
  'huddle:delete': z.strictObject({ id }),
  'huddle:pause': z.strictObject({ id }),
  'huddle:resume': z.strictObject({ id }),
  'huddle:extend': z.strictObject({ id }),
  'huddle:stopMember': z.strictObject({ id, chatId: id }),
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
    cadence: z.strictObject({
      every: z.enum(['day', 'week', 'month']),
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
        every: z.enum(['day', 'week', 'month']),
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
  'brain:info': none,
  'brain:ask': z.strictObject({
    question: z.string().trim().min(1).max(2000),
    history: z.array(z.strictObject({ role: z.enum(['user', 'assistant']), text: z.string().max(4000) })).max(8),
    model: z.enum(['haiku', 'sonnet']),
  }),
  'graph:node': z.strictObject({ id: z.string().min(1).max(1200) }),
  'graph:brief': z.strictObject({ id: z.string().min(1).max(1200) }),
  'graph:reveal': z.strictObject({ id: z.string().min(1).max(1200) }),
  'skills:list': none,
  'skills:refreshClaude': none,
  'skills:create': z.strictObject({
    name: z.string().trim().min(1).max(64),
    description: z.string().trim().min(1).max(500),
  }),
  'usage:report': none,
  /** accountId: a Claude account's id; none or null for the default one. */
  'usage:plan': z.strictObject({ refresh: z.boolean(), accountId: z.string().max(80).nullable().optional() }),
  'usage:summary': z.strictObject({ accountId: z.string().max(80).nullable().optional() }).optional(),
  'usage:account': z.strictObject({ accountId: z.string().max(80).nullable().optional() }),
  'usage:accountCached': z.strictObject({ accountId: z.string().max(80).nullable().optional() }),
  'tasks:list': none,
  'tasks:stop': z.strictObject({ chatId: id, taskId: z.string().min(1).max(200).optional() }),
  'tasks:clearFinished': none,
  'git:status': z.strictObject({ chatId: id }),
  'git:diffStat': z.strictObject({ chatId: id }),
  'git:projectDiffStat': z.strictObject({ projectId: id }),
  'git:diff': z.strictObject({ chatId: id, path: relPath }),
  'git:stage': z.strictObject({ chatId: id, paths: z.array(relPath).min(1).max(1000), stage: z.boolean() }),
  'git:discard': z.strictObject({ chatId: id, path: relPath }),
  'git:commit': z.strictObject({ chatId: id, message: z.string().trim().min(1).max(10_000), all: z.boolean() }),
  'git:draftMessage': z.strictObject({ chatId: id }),
  'git:mergeBack': z.strictObject({ chatId: id }),
  'files:list': z.strictObject({ chatId: id }),
  // Paths only ever come from the preload, read off real dropped or picked files.
  'attachments:addPaths': z.strictObject({ chatId: id, paths: z.array(z.string().min(3).max(1000)).min(1).max(10) }),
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
  'attachments:unsent': z.strictObject({ chatId: id, ids: z.array(id).max(20) }),
  'attachments:remove': z.strictObject({ id }),
  'preview:page': z.strictObject({ html: z.string().max(1024 * 1024) }),
  'chatFiles:list': z.strictObject({ chatId: id }),
  'chatFiles:preview': z.strictObject({ chatId: id, path: fileRef }),
  'chatFiles:open': z.strictObject({ chatId: id, path: fileRef }),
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
  }),
  'voice:transcribe': z.strictObject({
    data: z.instanceof(Uint8Array).refine((d) => d.byteLength > 0 && d.byteLength <= MAX_AUDIO_BYTES, {
      message: 'empty or over 25 MB',
    }),
    mime: z.enum(VOICE_MIME),
  }),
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
  'research:brief': z.strictObject({ chatId: id, question }),
  'research:open': z.strictObject({ chatId: id, question }),
  'search:query': z.strictObject({
    query: z.string().trim().min(1).max(500),
    projectId: id.optional(),
    provider: z.enum(PROVIDER_IDS).optional(),
    author: z.enum(AUTHORS).optional(),
    since: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .optional(),
  }),
  'notes:list': z.strictObject({ status: z.enum(['pending', 'approved', 'rejected']).optional() }),
  'notes:decide': z.strictObject({ id, approve: z.boolean() }),
  'notes:add': z.strictObject({ projectId: id.optional(), text: z.string().trim().min(1).max(2000) }),
  'data:exportChat': z.strictObject({ chatId: id }),
  'data:backup': none,
  'settings:get': none,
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
  'settings:setVaultExcluded': z.strictObject({ folders: z.array(z.string().trim().min(1).max(120)).max(30) }),
  'settings:setTier2Cap': z.strictObject({ usd: z.number().min(0).max(100_000).nullable() }),
  'mcp:list': none,
  'mcp:save': z.strictObject({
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
    }),
    replacing: mcpServerName.nullable().optional(),
  }),
  'mcp:remove': z.strictObject({ name: mcpServerName }),
  'mcp:setEnabled': z.strictObject({ name: mcpServerName, enabled: z.boolean() }),
  'mcp:test': z.strictObject({ name: mcpServerName }),
  'mcp:setLabForClaude': z.strictObject({ enabled: z.boolean() }),
  'lab:tools': none,
  'providers:status': none,
  'providers:models': z.strictObject({ provider: z.enum(PROVIDER_IDS) }),
  'providers:limits': z.strictObject({
    provider: z.enum(PROVIDER_IDS),
    accountId: z.string().max(80).nullable().optional(),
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
  'link:status': none,
  'link:setEnabled': z.strictObject({ enabled: z.boolean() }),
  'link:setListen': z.strictObject({ listen: z.union([z.ipv4(), z.literal('all')]).nullable() }),
  'link:pair': none,
  'link:revoke': z.strictObject({ id: z.string().regex(/^[0-9a-f]{12}$/) }),
  // Connections, model profiles and crews (docs/contracts.md, section 1). Values are checked again
  // in electron/store/profiles.ts; these only bound their size.
  'app:edition': none,
  'update:status': none,
  'update:check': none,
  'update:install': none,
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
  'connections:remove': z.strictObject({ id: uuidId }),
  'connections:check': z.strictObject({ id: uuidId }),
  'connections:models': z.strictObject({ id: uuidId }),
  'profiles:list': none,
  'profiles:add': profileInput,
  'profiles:update': profileInput.extend({ id: uuidId }),
  'profiles:remove': z.strictObject({ id: uuidId }),
  'profiles:reorder': z.strictObject({ ids: z.array(uuidId).max(500) }),
  'crews:list': none,
  'crews:save': z.strictObject({
    id: uuidId.optional(),
    name: z.string().max(200),
    profileIds: z.array(uuidId).max(8),
    createdAt: z.number().optional(),
  }),
  'crews:remove': z.strictObject({ id: uuidId }),
  'quickAsk:getSettings': none,
  'quickAsk:setSettings': z.strictObject({
    shortcut: z.string().max(80).optional(),
    defaultMode: z.enum(['overlay', 'chat']).optional(),
  }),
  'quickAsk:open': none,
  'quickAsk:hide': none,
  'quickAsk:targets': none,
  'quickAsk:startCapture': none,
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
  'quickAsk:openChat': z.strictObject({ chatId: id }),
} as const;

export type Channel = keyof typeof contract;
export type Input<C extends Channel> = z.output<(typeof contract)[C]>;

export function parseInput<C extends Channel>(channel: C, raw: unknown) {
  return contract[channel].safeParse(raw);
}

export function describeIssues(error: z.ZodError): string[] {
  return error.issues.map((i) => `${i.path.join('.') || '(input)'}: ${i.message}`);
}

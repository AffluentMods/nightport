import { ZESTSSH_DESKTOP_ONLY_CHANNELS } from '../zestssh/ipc';
// Phone access (the remote): the parts both ends share, and the pure checks the server makes. No
// Electron or browser imports, so it is tested on plain Node and bundled into the page as well.
//
// The phone runs the same page as the window. Each call is the window's own IPC call, sent as JSON:
// {channel, input} in, the handler's Result out. Bytes (a photo to attach, a recording) can't go in
// JSON, so a Uint8Array travels as {"$bytes": "<base64>"} and is turned back on the other side.

/** The port Nightport listens on for the phone, on the one address of the PC picked in Settings. */
export const REMOTE_PORT = 47820;
/** The largest call the phone may send (an attachment is at most 20 MB, which base64 makes ~27). */
export const MAX_CALL_BYTES = 32 * 1024 * 1024;
/** Where the phone keeps its key. */
export const TOKEN_STORAGE_KEY = 'nightport.remote.token';

/**
 * Channels only the window on the PC may call, never a paired phone: pairing and the link, paths
 * on the PC, API keys and accounts, MCP servers (they run programs), read rules and the tier map,
 * project access (my consent), file dialogs, and the updater (it runs an installer on the PC).
 */
export const DESKTOP_ONLY: ReadonlySet<string> = new Set([
  ...ZESTSSH_DESKTOP_ONLY_CHANNELS,
  'usage:modelPerformance',
  'driveArchive:run',
  'chats:watchDrafts',
  // What these send can be public at once: only from the window on the PC.
  'git:openPullRequest',
  'git:pushBranch',
  // Makes a repository in my folder: the question before it is asked on the PC.
  'git:startHistory',
  'graph:open',
  'graph:attach',
  // Moving files in the vault around, and changing my notes, memory and skills, is for the desktop.
  'vault:save',
  // A new skill is made from a template and then written with vault:save: on a phone it would stay the template.
  'skills:create',
  'skills:draft',
  'skills:draftStatus',
  'skills:draftEnd',
  'vault:cleanupInfo',
  'vault:setCleanup',
  'vault:cleanupNow',
  'vault:undoCleanup',
  'remote:status',
  'remote:setEnabled',
  'remote:setListen',
  'remote:setProxy',
  'remote:pair',
  'remote:revoke',
  'link:status',
  'link:setEnabled',
  'link:setListen',
  'link:usePort',
  'link:pair',
  'link:answerTyped',
  'link:hideTyped',
  'link:revoke',
  'link:setApproveRemote',
  'link:relay',
  'link:setRelay',
  // Which of my PCs may see each other is said on the PC itself.
  'computers:status',
  'computers:setSharing',
  'computers:invite',
  'computers:cancelInvite',
  'computers:approve',
  'computers:refuse',
  'computers:removeReader',
  'computers:follow',
  'computers:unfollow',
  'computers:refresh',
  'account:status',
  'account:signIn',
  'account:cancelSignIn',
  'account:signOut',
  'chatFiles:bytes',
  'chatFiles:workspaceList',
  'chatFiles:workspacePreview',
  'chatFiles:workspaceBytes',
  'git:phoneChanges',
  'git:phoneDiff',
  'chats:queueList',
  'attachments:addPaths',
  'attachments:snipScreen',
  'attachments:cancelSnip',
  // Signing in opens this PC's browser, and a key is typed here.
  'aiSignIn:ready',
  'aiSignIn:start',
  'aiSignIn:status',
  'aiSignIn:openAgain',
  'aiSignIn:copyLink',
  'aiSignIn:giveCode',
  'aiSignIn:check',
  'aiSignIn:cancel',
  'aiSignIn:openPage',
  'aiSignIn:hello',
  'aiSignIn:addKey',
  'connections:add',
  'connections:update',
  'connections:remove',
  'settings:setApiKey',
  'settings:setDenyRules',
  'settings:setAlwaysAllowedFiles',
  'settings:setProjectProfile',
  'chatFiles:saveAs',
  // My browser: its pairing key and the sites it may act on are the PC's to set.
  'browser:status',
  'browser:setEnabled',
  'browser:pairingCode',
  'browser:resetPairing',
  'browser:setSites',
  'browser:showExtension',
  'browser:extensionFolder',
  // A page with its scripts on is shown from the PC's own nppreview: scheme, which a phone can't load.
  'preview:page',
  // The phone has no microphone path, and the words and connection are the desktop's to set.
  'voice:get',
  'voice:set',
  'voice:transcribe',
  'voice:stop',
  'voice:download',
  'voice:cancelDownload',
  'voice:removeModel',
  // First start and its practice belong to the window on this computer.
  'firstStart:get',
  'firstStart:save',
  'practice:prepare',
  'practice:apply',
  'practice:undo',
  'practice:cleanup',
  // What is downloaded to the PC, and what runs there, is for who sits at it.
  'freeAi:look',
  'freeAi:get',
  'freeAi:pause',
  'freeAi:resume',
  'freeAi:cancel',
  'freeAi:remove',
  'freeAi:checkNewer',
  'freeAi:update',
  'freeAi:openPage',
  'settings:setWhenPlanEmpty',
  'settings:setNewChatMode',
  'settings:setNotices',
  'settings:setToolEventLog',
  'settings:setVaultExcluded',
  'settings:chooseVaultExcluded',
  'recording:set',
  'claudeAccounts:add',
  // My accounts on every model: their sign-in folders are this computer's.
  'accounts:list',
  'accounts:add',
  'accounts:rename',
  'accounts:remove',
  'accounts:setForNewChats',
  'accounts:openFolder',
  'claudeAccounts:remove',
  'claudeAccounts:setHelper',
  'mcp:save',
  'mcp:remove',
  'mcp:setEnabled',
  'mcp:test',
  'mcp:probe',
  'mcp:oauthSignIn',
  'mcp:oauthSignOut',
  'mcp:registrySearch',
  'mcp:setLabForClaude',
  'chats:setWorkspaceAccess',
  'tiers:set',
  'images:chooseComfyFolder',
  'images:chooseWorkflow',
  'vault:importClaudeExport',
  'data:storage',
  // A phone may see my own versions of an AI, and never make or change one.
  'profiles:setForNewChats',
  'versions:add',
  'versions:update',
  'versions:remove',
  'versions:reorder',
  // A backup is a file on the computer, and putting one back restarts Nightport there.
  'backup:status',
  'backup:make',
  'backup:choose',
  'backup:putBack',
  'backup:work',
  'backup:forget',
  'backup:seen',
  'data:cleanCopy',
  // Automatic archiving of quiet chats: configured and run on the PC.
  'chats:autoArchive',
  'chats:setAutoArchive',
  'chats:runAutoArchive',
  'chats:dismissAutoArchived',
  'settings:setTier2Cap',
  'update:status',
  'update:check',
  'update:install',
  'update:work',
  'update:setAtQuit',
  'app:markVersionSeen',
  'app:setTitleBarColors',
  'app:moveNoticeSeen',
  'quickAsk:getSettings',
  'quickAsk:setSettings',
  'quickAsk:open',
  'quickAsk:hide',
  'quickAsk:targets',
  'quickAsk:startCapture',
  'quickAsk:paste',
  'quickAsk:snipData',
  'quickAsk:snipComplete',
  'quickAsk:submit',
  'quickAsk:openChat',
  // A shell can do anything on the PC: only the window there opens or types in one.
  'terminal:shells',
  'terminal:list',
  'terminal:open',
  'terminal:attach',
  'terminal:write',
  'terminal:resize',
  'terminal:drawn',
  'terminal:close',
  // Game checks run an engine on this computer: from its own window.
  'games:status',
  'games:running',
  'games:log',
  'games:words',
  'games:run',
  'games:stop',
  'games:proofs',
  'games:proofWord',
  'games:proofClose',
  'games:proofPicture',
  'games:setAuto',
  'games:setTests',
  'games:pickEngine',
  // Whether a project is a Roblox game Nightport may check is the owner's word, given where the game is.
  'roblox:state',
  'roblox:look',
  'roblox:enable',
  'roblox:disable',
  'roblox:knowledge',
  'roblox:addKnowledge',
  // The built-in development knowledge is a page of the window; the phone has none for it yet.
  'knowledge:map',
  'knowledge:topics',
  'knowledge:search',
  'knowledge:read',
  // Setting up a game's studio writes notes into the project and makes chats: from the window too.
  'verification:preview',
  'verification:run',
  'verification:runs',
  'verification:stop',
  'verification:dismiss',
  'gameStudio:statuses',
  'gameStudio:status',
  'gameStudio:preview',
  'gameStudio:apply',
  'gameStudio:history',
  'gameStudio:rollback',
  'gameStudio:later',
  'quickAsk:sentAs',
  // Review feed and Needs you: desktop-only in v1 (phone tab waits until desktop settles).
  'deliverables:list',
  'deliverables:get',
  'deliverables:approve',
  'deliverables:requestChanges',
  'deliverables:attachPlaytest',
  'deliverables:pendingCards',
  'deliverables:answeredCards',
  // The saved copies behind undo: a phone gets calls of its own, with limits and without secret names (docs/UNDO.md).
  'undo:copying',
  'undo:startWithout',
  'undo:messages',
  'undo:files',
  'undo:answer',
  'undo:lines',
  'undo:turns',
  'undo:plan',
  'undo:planTo',
  'undo:beyond',
  'undo:undo',
  'undo:undoTo',
  'undo:bringBack',
  'undo:finish',
  'undo:canUndo',
  'undo:notKept',
  'undo:phoneList',
  'undo:phonePlan',
  'undo:phoneUndo',
  'undo:promise',
  'undo:space',
  'undo:setLimits',
  'undo:forget',
  'undo:freeBig',
  // Shared resource locks (e.g. Android emulator/device): desktop-only; renderer never acquires locks.
  'locks:list',
  'locks:get',
  'locks:forceRelease',
  // Keep-awake, snooze and worktree sleep controls: desktop-only.
  'app:keepAwake',
  'app:setKeepAwake',
  'chats:setSnooze',
  'chats:sleepWorktree',
  'chats:linkWorktreeDeps',
  'browser:pickElement',
  // The page beside a chat is a view in this PC's window: desktop-only.
  'running:find',
  'running:show',
  'running:place',
  'running:cover',
  'running:again',
  'running:enter',
  'running:pick',
  'running:stopPick',
  'running:picture',
  'running:openOutside',
  'running:close',
  // Embedded Android emulator and USB device controls: desktop-only.
  'android:status',
  'android:refresh',
  'android:startEmulator',
  'android:stopEmulator',
  'android:startStream',
  'android:stopStream',
  'android:touch',
  'android:swipe',
  'android:key',
  'android:text',
  'android:rotate',
  'android:screenshot',
  'android:attachScreenshot',
  'android:logcat',
  'android:clearLogcat',
  'android:pickApk',
  'android:installApk',
  'android:launchApp',
  'android:stopApp',
  'android:setBridgeEnabled',
  // Plans, budgets and the orchestrator: desktop-only.
  'budgets:tiers',
  'budgets:setTier',
  'budgets:recheck',
  'budgets:telemetry',
  'budgets:game',
  'budgets:setGame',
  'orchestrator:state',
  'orchestrator:saveRole',
  'orchestrator:removeRole',
  'orchestrator:setMatrix',
  'orchestrator:setCrossReview',
  'orchestrator:preview',
  'orchestrator:delegate',
  'orchestrator:setPaused',
  // Local Artwork Vault & BYO Create Studio: desktop-only.
  'artworkVault:listPacks',
  'artworkVault:pickPack',
  'artworkVault:installPack',
  'artworkVault:removePack',
  'artworkVault:facets',
  'artworkVault:search',
  'artworkVault:thumbnail',
  'artworkVault:modelData',
  'artworkVault:stageToGame',
  'artworkVault:openShared',
  'artworkVault:listProjectAssets',
  'artworkVault:projectMedia',
  'artworkVault:assetUses',
  'artworkVault:copyToProject',
  'artworkVault:showInFolder',
  'catalog:status',
  'catalog:search',
  'catalog:add',
  'createStudio:makePicture',
  'createStudio:providers',
  'createStudio:setProviderKey',
  'createStudio:getSpendCap',
  'createStudio:setSpendCap',
  'createStudio:listJobs',
  'createStudio:requestJob',
  'createStudio:approveJob',
  'createStudio:denyJob',
  // Brain Watch Agents live highlight: desktop-only.
  'graph:watchActivity',
  // The assistant sets things up across every chat: the PC's alone.
  'assistant:get',
  'assistant:ask',
  'assistant:setModel',
  'assistant:reset',
  // Broadcast dispatch and delivery strip: desktop-only.
  // It makes worktrees and starts several chats at once: from the window on the PC, like Broadcast.
  'compare:start',
  'compare:add',
  'compare:list',
  'compare:get',
  'compare:diff',
  'compare:keep',
  'compare:archiveRest',
  'compare:forget',
  'broadcast:start',
  'broadcast:get',
  'broadcast:list',
  'broadcast:stop',
  'broadcast:retry',
  'assistant:stop',
  'assistant:retry',
  'assistant:answer',
  'assistant:undo',
  'assistant:approveProposal',
  'assistant:dismissProposal',
  // The Brain's cards read and write files in project folders: desktop-only.
  'chats:moveProject',
  'chats:setTabPinned',
  'cards:list',
  'cards:get',
  'cards:save',
  'cards:create',
  'cards:cover',
  'cards:openExternal',
  'cards:folders',
  'cards:reindex',
  'cards:distill',
  // Hivemind creation and AI/MCP setup: desktop-only.
  'projectFolders:createHivemind',
  // Teams: made and run from the PC. A phone writes to the lead's chat, which moves the team too.
  'teams:list',
  'teams:create',
  'teams:setPaused',
  'teams:setIdeas',
  'teams:setLead',
  'teams:addBuilder',
  'teams:removeBuilder',
  'teams:end',
  'setup:state',
  'setup:markDone',
  'setup:detectClients',
  'setup:pasteText',
  'setup:connectClient',
  'setup:proposals',
  'setup:decideProposal',
  // Windows and dialogs that open on the PC (Explorer, the browser, a file's app, a folder picker):
  // a phone must never pop them up on a desk it isn't at.
  'app:openDataFolder',
  'app:openFolder',
  'app:openClaudeUsage',
  'app:openSupport',
  'projects:pickFolder',
  // New folders on the PC's disk, and a download to it: made where I can see them.
  'projects:place',
  'projects:pickPlace',
  'projects:create',
  'projects:clone',
  'projects:stopClone',
  'chats:openIn',
  // Moving a chat to another AI spends another plan: decided on the PC.
  'chats:switchCost',
  'chats:switchTo',
  'chats:openPath',
  'chats:openLink',
  'links:open',
  'huddle:fileOpen',
  // Which model the chats that join a huddle use: picked on the PC, used by every huddle.
  'huddle:guestModels',
  'huddle:setGuestModel',
  'huddle:fileReveal',
  'graph:reveal',
  'chatFiles:open',
  'chatFiles:reveal',
  'chatFiles:openInObsidian',
  'vault:openInObsidian',
  'vault:reveal',
  'vault:openClaude',
  'vault:editMemory',
  'vault:openSkillsFolder',
  'research:importGemini',
  'research:open',
  'attachments:pick',
  'profile:choosePicture',
  'data:exportChat',
  // The main process's questions answer in the PC's own window: never from a phone.
  'asks:seen',
  'asks:answer',
]);

/**
 * Channels a paired phone may call: an explicit list, so a new channel is the PC's alone until it
 * is added here (tests/unit/remote.test.ts checks every channel is in exactly one of the two).
 */
export const PHONE_CHANNELS: ReadonlySet<string> = new Set([
  'app:info',
  'app:edit',
  'projects:list',
  'projects:folders',
  'projects:add',
  'projects:remove',
  'projects:move',
  'projects:setPinned',
  'projects:setLead',
  'projects:general',
  'projectFolders:list',
  'projectFolders:create',
  'projectFolders:rename',
  'projectFolders:setCollapsed',
  'projectFolders:setColor',
  'projectFolders:remove',
  'projectFolders:addTrio',
  'projectFolders:move',
  'chats:list',
  'chats:setStarred',
  'chats:commands',
  'chats:markOpened',
  'chats:setListFolder',
  'chats:place',
  'chats:retarget',
  'chats:pinned',
  'chats:activity',
  'chats:create',
  'chats:setProfile',
  'chats:helpers',
  'claudeAccounts:list',
  'chats:archiveCheck',
  'chats:rename',
  'chats:archive',
  'chats:archived',
  'chats:archivedText',
  'chats:restore',
  'chats:deleteForever',
  'chats:discardIfEmpty',
  'chats:setDraft',
  'chats:snapshot',
  'chats:find',
  'chats:workspaceAccess',
  'chats:messagePage',
  'chats:send',
  'chats:sendNow',
  'chats:editResend',
  'chats:retry',
  'chats:trouble',
  'chats:waitForPlan',
  'chats:queueEdit',
  'chats:queueRemove',
  'chats:queueSendNow',
  'chats:queueSendNext',
  'chats:queueHold',
  'chats:queueMove',
  'chats:queueReorder',
  'chats:interrupt',
  'chats:silent',
  'chats:answerPermission',
  'chats:setOptions',
  'chats:rewind',
  'chats:setPaused',
  'chats:sendHeld',
  'chats:setRole',
  'chats:setTeamRole',
  'routes:change',
  'handoffs:list',
  'handoffs:get',
  'handoffs:send',
  'handoffs:reject',
  'tiers:list',
  'tiers:economics',
  'huddle:start',
  'huddle:startChat',
  'huddle:say',
  'huddle:continue',
  'huddle:finish',
  'huddle:stop',
  'huddle:delete',
  'huddle:pause',
  'huddle:resume',
  'huddle:extend',
  'huddle:add',
  'huddle:stopMember',
  'huddle:leaveOut',
  'huddle:get',
  'huddle:list',
  'huddle:members',
  'huddle:files',
  'huddle:filePreview',
  'city:approvals',
  'city:work',
  'graph:snapshot',
  'brain:activity',
  'schedules:list',
  'schedules:create',
  'schedules:update',
  'schedules:remove',
  'schedules:runNow',
  'schedules:accept',
  'reminders:list',
  'reminders:add',
  'reminders:remove',
  'brain:info',
  'brain:ask',
  'graph:node',
  'graph:brief',
  'skills:list',
  'skills:refreshClaude',
  'skills:setMode',
  'skills:read',
  'skills:which',
  'skills:makeMine',
  'usage:report',
  'usage:plan',
  'usage:summary',
  'usage:account',
  'usage:accountCached',
  'tasks:list',
  'tasks:stop',
  'tasks:clearFinished',
  'tasks:chat',
  'tasks:detail',
  'git:status',
  'git:diffStat',
  'git:projectDiffStat',
  'git:diff',
  'git:stage',
  'git:discard',
  'git:commit',
  'git:draftMessage',
  'git:mergeBack',
  'git:copyFiles',
  'git:discardCopy',
  'git:checkpoints',
  'git:restorePoint',
  'git:pullRequest',
  'git:draftPullRequest',
  'git:pullRequestFeedback',
  'files:list',
  'attachments:addData',
  'attachments:remove',
  'attachments:unsent',
  'chatFiles:list',
  'chatFiles:preview',
  'chatFiles:saveSnippet',
  'chatFiles:moveToLibrary',
  'chatFiles:linked',
  'vault:info',
  'vault:search',
  'vault:read',
  'vault:source',
  'research:brief',
  'search:query',
  'search:files',
  'notes:list',
  'notes:decide',
  'notes:add',
  'settings:get',
  'recording:get',
  'profile:get',
  'profile:setName',
  'profile:removePicture',
  'images:settings',
  'images:geminiModels',
  'images:setGeminiModel',
  'images:setDailyLimit',
  'images:useBuiltInWorkflow',
  'images:stopComfy',
  'settings:setDefaults',
  'settings:setSimpleView',
  'mcp:list',
  'lab:tools',
  'providers:status',
  'providers:models',
  'providers:limits',
  'providers:ask',
  'claude:models',
  'claude:sessions',
  'claude:importSession',
  'app:edition',
  'connections:list',
  'connections:check',
  'connections:models',
  'profiles:list',
  'profiles:forNewChats',
  'profiles:add',
  'profiles:update',
  'profiles:remove',
  'profiles:reorder',
  'versions:list',
  'crews:list',
  'crews:save',
  'crews:remove',
]);

/** Whether a paired phone may call a channel. */
export function remoteAllowed(channel: string): boolean {
  return PHONE_CHANNELS.has(channel) && !DESKTOP_ONLY.has(channel);
}

const BYTES = '$bytes';

function toBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined')
    return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64');
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

function fromBase64(text: string): Uint8Array {
  if (typeof Buffer !== 'undefined') return new Uint8Array(Buffer.from(text, 'base64'));
  const s = atob(text);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

/** A value made fit for JSON: every Uint8Array (and Buffer) becomes {"$bytes": base64}. */
export function encodeWire(value: unknown): unknown {
  if (value instanceof Uint8Array) return { [BYTES]: toBase64(value) };
  if (Array.isArray(value)) return value.map(encodeWire);
  if (value && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) if (v !== undefined) out[k] = encodeWire(v);
    return out;
  }
  return value;
}

/** The reverse of encodeWire, on JSON just parsed. */
export function decodeWire(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(decodeWire);
  if (value && typeof value === 'object') {
    const entries = Object.entries(value);
    if (entries.length === 1 && entries[0]![0] === BYTES && typeof entries[0]![1] === 'string')
      return fromBase64(entries[0]![1]);
    const out: Record<string, unknown> = {};
    for (const [k, v] of entries) out[k] = decodeWire(v);
    return out;
  }
  return value;
}

/** True for an IPv4 address in 100.64.0.0/10, the range Tailscale hands out. */
export function isTailscaleV4(address: string): boolean {
  const m = /^100\.(\d{1,3})\.\d{1,3}\.\d{1,3}$/.exec(address);
  if (!m) return false;
  const second = Number(m[1]);
  return second >= 64 && second <= 127;
}

/** The PC's Tailscale address, from os.networkInterfaces(); null when Tailscale isn't up. */
export function tailscaleAddress(
  interfaces: Record<string, { address: string; family: string | number; internal: boolean }[] | undefined>,
): string | null {
  for (const list of Object.values(interfaces)) {
    for (const a of list ?? []) {
      if (!a.internal && (a.family === 'IPv4' || a.family === 4) && isTailscaleV4(a.address)) return a.address;
    }
  }
  return null;
}

type Interfaces = Record<string, { address: string; family: string | number; internal: boolean }[] | undefined>;

/** One of the PC's IPv4 addresses the phone could reach it on. */
export interface PcAddress {
  address: string;
  /** The network adapter's name ("Ethernet", "Wi-Fi", "Tailscale"). */
  name: string;
  tailscale: boolean;
}

/**
 * The PC's own IPv4 addresses: its LAN ones (a phone on a VPN that routes into the LAN reaches it on
 * one of these) and a Tailscale one.
 * Not loopback, not link-local (169.254: no network gave it).
 */
export function pcAddresses(interfaces: Interfaces): PcAddress[] {
  const out: PcAddress[] = [];
  for (const [name, list] of Object.entries(interfaces))
    for (const a of list ?? [])
      if (!a.internal && (a.family === 'IPv4' || a.family === 4) && !a.address.startsWith('169.254.'))
        out.push({ address: a.address, name, tailscale: isTailscaleV4(a.address) });
  return out;
}

/**
 * Where to listen: the address I picked, while the PC has it; else (none picked) its Tailscale
 * address. Never every address (0.0.0.0): only the one network I chose can reach it.
 */
export function listenAddress(
  interfaces: Interfaces,
  picked: string | null,
): { host: string; problem: null } | { host: null; problem: string } {
  if (picked) {
    if (pcAddresses(interfaces).some((a) => a.address === picked)) return { host: picked, problem: null };
    return {
      host: null,
      problem: `This computer no longer has the address ${picked} (its network changed?). Pick another below. Nightport checks again every minute.`,
    };
  }
  const ts = tailscaleAddress(interfaces);
  if (ts) return { host: ts, problem: null };
  return {
    host: null,
    problem:
      'Pick the address your phone reaches this computer on, below (its LAN address, if your VPN routes into your network).',
  };
}

/**
 * The Host header must name the address the server listens on, or the name my reverse proxy
 * serves it under (https://nightport.example.com passes its own Host on). A page on some
 * other site can't then reach this server by pointing its own name at the address (DNS rebinding).
 */
export function hostAllowed(
  hostHeader: string | undefined,
  host: string,
  port: number,
  proxyHost: string | null = null,
): boolean {
  if (!hostHeader) return false;
  return hostHeader === `${host}:${port}` || (proxyHost !== null && hostHeader.toLowerCase() === proxyHost);
}

/**
 * The address the phone opens when a reverse proxy in front of Nightport gives it HTTPS
 * with a certificate of its own: an https origin and nothing else, or why not. Returns the
 * origin ("https://nightport.example.com") and the Host header the proxy will send.
 */
export function parseProxyUrl(text: string): { origin: string; host: string } | { error: string } {
  let u: URL;
  try {
    u = new URL(text.trim());
  } catch {
    return { error: "That isn't an address. Write it like https://nightport.example.com" };
  }
  if (u.protocol !== 'https:') return { error: 'The address on your phone has to start with https://' };
  if (u.username || u.password) return { error: "The address can't have a name or password in it." };
  if ((u.pathname !== '/' && u.pathname !== '') || u.search || u.hash)
    return { error: 'Just the address, without a path: https://nightport.example.com' };
  return { origin: u.origin, host: u.host.toLowerCase() };
}

/** The key from "Authorization: Bearer <key>", or null. */
export function bearer(header: string | undefined): string | null {
  const m = /^Bearer ([A-Za-z0-9_-]{32,128})$/.exec(header ?? '');
  return m ? m[1]! : null;
}

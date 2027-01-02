// The only bridge between the sandboxed renderer and the main process: named functions, one IPC
// channel each. The main process validates every input (electron/ipc/contract.ts).
import { contextBridge, ipcRenderer, webUtils, type IpcRendererEvent } from 'electron';
import type { BroadcastSnapshot } from './shared/broadcast';
import type { FreeAiStatus } from './shared/free-ai';
import type {
  AndroidFrameEvent,
  PreviewState,
  AppAsk,
  ChatEventEnvelope,
  FirstCopy,
  NightportApi,
  ResourceLockSnapshot,
  TerminalEvent,
  SignInStatus,
  UpdateStatus,
  TypedPairingView,
} from './shared/types';

const call = (channel: string, input?: unknown) => ipcRenderer.invoke(channel, input);

const api: NightportApi = {
  app: {
    info: () => call('app:info'),
    openDataFolder: () => call('app:openDataFolder'),
    openClaudeUsage: () => call('app:openClaudeUsage'),
    openSupport: () => call('app:openSupport'),
    edit: (input) => call('app:edit', input),
    openFolder: () => call('app:openFolder'),
    markVersionSeen: () => call('app:markVersionSeen'),
    setTitleBarColors: (input) => call('app:setTitleBarColors', input),
    moveNoticeSeen: () => call('app:moveNoticeSeen'),
    keepAwake: () => call('app:keepAwake'),
    setKeepAwake: (input) => call('app:setKeepAwake', input),
  },
  projects: {
    list: () => call('projects:list'),
    pickFolder: () => call('projects:pickFolder'),
    add: (input) => call('projects:add', input),
    place: () => call('projects:place'),
    pickPlace: () => call('projects:pickPlace'),
    create: (input) => call('projects:create', input),
    clone: (input) => call('projects:clone', input),
    stopClone: () => call('projects:stopClone'),
    folders: () => call('projects:folders'),
    remove: (input) => call('projects:remove', input),
    move: (input) => call('projects:move', input),
    setPinned: (input) => call('projects:setPinned', input),
    setLead: (input) => call('projects:setLead', input),
    general: () => call('projects:general'),
  },
  projectFolders: {
    list: () => call('projectFolders:list'),
    create: (input) => call('projectFolders:create', input),
    rename: (input) => call('projectFolders:rename', input),
    setCollapsed: (input) => call('projectFolders:setCollapsed', input),
    setColor: (input) => call('projectFolders:setColor', input),
    remove: (input) => call('projectFolders:remove', input),
    addTrio: (input) => call('projectFolders:addTrio', input),
    createHivemind: (input) => call('projectFolders:createHivemind', input),
    move: (input) => call('projectFolders:move', input),
  },
  teams: {
    list: () => call('teams:list'),
    create: (input) => call('teams:create', input),
    setPaused: (input) => call('teams:setPaused', input),
    setIdeas: (input) => call('teams:setIdeas', input),
    setLead: (input) => call('teams:setLead', input),
    addBuilder: (input) => call('teams:addBuilder', input),
    removeBuilder: (input) => call('teams:removeBuilder', input),
    end: (input) => call('teams:end', input),
  },
  chats: {
    list: (input) => call('chats:list', input),
    moveProject: (input) => call('chats:moveProject', input),
    setTabPinned: (input) => call('chats:setTabPinned', input),
    setStarred: (input) => call('chats:setStarred', input),
    setSnooze: (input) => call('chats:setSnooze', input),
    sleepWorktree: (input) => call('chats:sleepWorktree', input),
    linkWorktreeDeps: (input) => call('chats:linkWorktreeDeps', input),
    openIn: (input) => call('chats:openIn', input),
    commands: (input) => call('chats:commands', input),
    openPath: (input) => call('chats:openPath', input),
    openLink: (input) => call('chats:openLink', input),
    markOpened: (input) => call('chats:markOpened', input),
    watchDrafts: (input) => call('chats:watchDrafts', input),
    setListFolder: (input) => call('chats:setListFolder', input),
    place: (input) => call('chats:place', input),
    retarget: (input) => call('chats:retarget', input),
    switchCost: (input) => call('chats:switchCost', input),
    switchTo: (input) => call('chats:switchTo', input),
    helpers: (input) => call('chats:helpers', input),
    pinned: () => call('chats:pinned'),
    activity: () => call('chats:activity'),
    create: (input) => call('chats:create', input),
    rename: (input) => call('chats:rename', input),
    setProfile: (input) => call('chats:setProfile', input),
    archive: (input) => call('chats:archive', input),
    archiveCheck: (input) => call('chats:archiveCheck', input),
    snapshot: (input) => call('chats:snapshot', input),
    find: (input) => call('chats:find', input),
    messagePage: (input) => call('chats:messagePage', input),
    workspaceAccess: (input) => call('chats:workspaceAccess', input),
    setWorkspaceAccess: (input) => call('chats:setWorkspaceAccess', input),
    send: (input) => call('chats:send', input),
    archived: () => call('chats:archived'),
    archivedText: (input) => call('chats:archivedText', input),
    autoArchive: () => call('chats:autoArchive'),
    setAutoArchive: (input) => call('chats:setAutoArchive', input),
    runAutoArchive: () => call('chats:runAutoArchive'),
    dismissAutoArchived: (input) => call('chats:dismissAutoArchived', input),
    restore: (input) => call('chats:restore', input),
    deleteForever: (input) => call('chats:deleteForever', input),
    discardIfEmpty: (input) => call('chats:discardIfEmpty', input),
    setDraft: (input) => call('chats:setDraft', input),
    sendNow: (input) => call('chats:sendNow', input),
    editResend: (input) => call('chats:editResend', input),
    retry: (input) => call('chats:retry', input),
    trouble: (input) => call('chats:trouble', input),
    waitForPlan: (input) => call('chats:waitForPlan', input),
    queueList: (input) => call('chats:queueList', input),
    queueEdit: (input) => call('chats:queueEdit', input),
    queueRemove: (input) => call('chats:queueRemove', input),
    queueSendNow: (input) => call('chats:queueSendNow', input),
    queueSendNext: (input) => call('chats:queueSendNext', input),
    queueHold: (input) => call('chats:queueHold', input),
    queueMove: (input) => call('chats:queueMove', input),
    queueReorder: (input) => call('chats:queueReorder', input),
    interrupt: (input) => call('chats:interrupt', input),
    silent: (input) => call('chats:silent', input),
    answerPermission: (input) => call('chats:answerPermission', input),
    setOptions: (input) => call('chats:setOptions', input),
    rewind: (input) => call('chats:rewind', input),
    setPaused: (input) => call('chats:setPaused', input),
    sendHeld: (input) => call('chats:sendHeld', input),
    setRole: (input) => call('chats:setRole', input),
    setTeamRole: (input) => call('chats:setTeamRole', input),
    onEvent: (listener) => {
      const handler = (_event: IpcRendererEvent, envelope: ChatEventEnvelope) => listener(envelope);
      ipcRenderer.on('chat:event', handler);
      return () => {
        ipcRenderer.removeListener('chat:event', handler);
      };
    },
  },
  routes: {
    change: (input) => call('routes:change', input),
  },
  deliverables: {
    list: (input) => call('deliverables:list', input),
    get: (input) => call('deliverables:get', input),
    approve: (input) => call('deliverables:approve', input),
    requestChanges: (input) => call('deliverables:requestChanges', input),
    attachPlaytest: (input) => call('deliverables:attachPlaytest', input),
    pendingCards: () => call('deliverables:pendingCards'),
    answeredCards: () => call('deliverables:answeredCards'),
  },
  handoffs: {
    list: (input) => call('handoffs:list', input),
    get: (input) => call('handoffs:get', input),
    send: (input) => call('handoffs:send', input),
    reject: (input) => call('handoffs:reject', input),
  },
  schedules: {
    list: () => call('schedules:list'),
    create: (input) => call('schedules:create', input),
    update: (input) => call('schedules:update', input),
    remove: (input) => call('schedules:remove', input),
    runNow: (input) => call('schedules:runNow', input),
    accept: (input) => call('schedules:accept', input),
    reminders: () => call('reminders:list'),
    stopReminder: (input) => call('reminders:remove', input),
    addReminder: (input) => call('reminders:add', input),
  },
  huddle: {
    start: (input) => call('huddle:start', input),
    startChat: (input) => call('huddle:startChat', input),
    guestModels: () => call('huddle:guestModels'),
    setGuestModel: (input) => call('huddle:setGuestModel', input),
    say: (input) => call('huddle:say', input),
    continue: (input) => call('huddle:continue', input),
    finish: (input) => call('huddle:finish', input),
    stop: (input) => call('huddle:stop', input),
    delete: (input) => call('huddle:delete', input),
    pause: (input) => call('huddle:pause', input),
    resume: (input) => call('huddle:resume', input),
    extend: (input) => call('huddle:extend', input),
    add: (input) => call('huddle:add', input),
    stopMember: (input) => call('huddle:stopMember', input),
    leaveOut: (input) => call('huddle:leaveOut', input),
    get: (input) => call('huddle:get', input),
    list: () => call('huddle:list'),
    members: (input) => call('huddle:members', input),
    files: (input) => call('huddle:files', input),
    filePreview: (input) => call('huddle:filePreview', input),
    fileOpen: (input) => call('huddle:fileOpen', input),
    fileReveal: (input) => call('huddle:fileReveal', input),
  },
  tiers: {
    list: () => call('tiers:list'),
    economics: () => call('tiers:economics'),
    set: (input) => call('tiers:set', input),
  },
  city: {
    approvals: () => call('city:approvals'),
    work: () => call('city:work'),
  },
  graph: {
    watchActivity: () => call('graph:watchActivity'),
    snapshot: () => call('graph:snapshot'),
    activity: () => call('brain:activity'),
    assistantInfo: () => call('brain:info'),
    ask: (input) => call('brain:ask', input),
    node: (input) => call('graph:node', input),
    brief: (input) => call('graph:brief', input),
    reveal: (input) => call('graph:reveal', input),
    open: (input) => call('graph:open', input),
    attach: (input) => call('graph:attach', input),
  },
  assistant: {
    get: () => call('assistant:get'),
    ask: (input) => call('assistant:ask', input),
    setModel: (input) => call('assistant:setModel', input),
    reset: () => call('assistant:reset'),
    stop: () => call('assistant:stop'),
    answer: (input) => call('assistant:answer', input),
    undo: (input) => call('assistant:undo', input),
    retry: (input) => call('assistant:retry', input),
    approveProposal: (input) => call('assistant:approveProposal', input),
    dismissProposal: (input) => call('assistant:dismissProposal', input),
  },
  compare: {
    start: (input) => call('compare:start', input),
    add: (input) => call('compare:add', input),
    list: () => call('compare:list'),
    get: (input) => call('compare:get', input),
    diff: (input) => call('compare:diff', input),
    keep: (input) => call('compare:keep', input),
    archiveRest: (input) => call('compare:archiveRest', input),
    forget: (input) => call('compare:forget', input),
  },
  broadcast: {
    start: (input) => call('broadcast:start', input),
    get: (input) => call('broadcast:get', input),
    list: () => call('broadcast:list'),
    stop: (input) => call('broadcast:stop', input),
    retry: (input) => call('broadcast:retry', input),
    onChanged: (listener) => {
      const handler = (_event: IpcRendererEvent, snap: BroadcastSnapshot) => listener(snap);
      ipcRenderer.on('broadcast:changed', handler);
      return () => {
        ipcRenderer.removeListener('broadcast:changed', handler);
      };
    },
  },
  cards: {
    list: (input) => call('cards:list', input),
    get: (input) => call('cards:get', input),
    save: (input) => call('cards:save', input),
    create: (input) => call('cards:create', input),
    cover: (input) => call('cards:cover', input),
    openExternal: (input) => call('cards:openExternal', input),
    folders: (input) => call('cards:folders', input),
    reindex: () => call('cards:reindex'),
    distill: (input) => call('cards:distill', input),
  },
  skills: {
    list: () => call('skills:list'),
    refreshClaude: () => call('skills:refreshClaude'),
    setMode: (input) => call('skills:setMode', input),
    read: (input) => call('skills:read', input),
    which: (input) => call('skills:which', input),
    makeMine: (input) => call('skills:makeMine', input),
    create: (input) => call('skills:create', input),
    draft: (input) => call('skills:draft', input),
    draftStatus: (input) => call('skills:draftStatus', input),
    draftEnd: (input) => call('skills:draftEnd', input),
  },
  zestssh: {
    status: () => call('zestssh:status'),
    refresh: () => call('zestssh:refresh'),
    configure: (input) => call('zestssh:configure', input),
    disconnect: () => call('zestssh:disconnect'),
    listHostAliases: (input) => call('zestssh:listHostAliases', input),
    listChatGrants: () => call('zestssh:listChatGrants'),
    getChatGrant: (input) => call('zestssh:getChatGrant', input),
    setChatGrant: (input) => call('zestssh:setChatGrant', input),
    revokeChatGrant: (input) => call('zestssh:revokeChatGrant', input),
  },
  driveArchive: { run: (input) => call('driveArchive:run', input) },
  usage: {
    report: () => call('usage:report'),
    modelPerformance: () => call('usage:modelPerformance'),
    plan: (input) => call('usage:plan', input),
    summary: (input) => call('usage:summary', input),
    account: (input) => call('usage:account', input),
    accountCached: (input) => call('usage:accountCached', input),
  },
  tasks: {
    list: () => call('tasks:list'),
    stop: (input) => call('tasks:stop', input),
    clearFinished: () => call('tasks:clearFinished'),
    chat: (input) => call('tasks:chat', input),
    detail: (input) => call('tasks:detail', input),
  },
  git: {
    status: (input) => call('git:status', input),
    startHistory: (input) => call('git:startHistory', input),
    diffStat: (input) => call('git:diffStat', input),
    projectDiffStat: (input) => call('git:projectDiffStat', input),
    diff: (input) => call('git:diff', input),
    phoneChanges: (input) => call('git:phoneChanges', input),
    phoneDiff: (input) => call('git:phoneDiff', input),
    stage: (input) => call('git:stage', input),
    discard: (input) => call('git:discard', input),
    commit: (input) => call('git:commit', input),
    draftMessage: (input) => call('git:draftMessage', input),
    mergeBack: (input) => call('git:mergeBack', input),
    copyFiles: (input) => call('git:copyFiles', input),
    discardCopy: (input) => call('git:discardCopy', input),
    checkpoints: (input) => call('git:checkpoints', input),
    restorePoint: (input) => call('git:restorePoint', input),
    pullRequest: (input) => call('git:pullRequest', input),
    openPullRequest: (input) => call('git:openPullRequest', input),
    pushBranch: (input) => call('git:pushBranch', input),
    draftPullRequest: (input) => call('git:draftPullRequest', input),
    pullRequestFeedback: (input) => call('git:pullRequestFeedback', input),
  },
  files: {
    list: (input) => call('files:list', input),
    pathForFile: (file) => webUtils.getPathForFile(file),
  },
  attachments: {
    // Only real files have a path here (webUtils), so the page can't name an arbitrary file.
    addFiles: (chatId, files) =>
      call('attachments:addPaths', { chatId, paths: files.map((f) => webUtils.getPathForFile(f)).filter(Boolean) }),
    addData: (input) => call('attachments:addData', input),
    pick: (input) => call('attachments:pick', input),
    snipScreen: (input) => call('attachments:snipScreen', input),
    cancelSnip: (input) => call('attachments:cancelSnip', input),
    canSnipScreen: process.platform === 'win32',
    unsent: (input) => call('attachments:unsent', input),
    remove: (input) => call('attachments:remove', input),
  },
  voice: {
    get: () => call('voice:get'),
    set: (input) => call('voice:set', input),
    transcribe: (input) => call('voice:transcribe', input),
    stop: (input) => call('voice:stop', input),
    download: () => call('voice:download'),
    cancelDownload: () => call('voice:cancelDownload'),
    removeModel: () => call('voice:removeModel'),
  },
  freeAi: {
    look: () => call('freeAi:look'),
    get: (input) => call('freeAi:get', input),
    pause: () => call('freeAi:pause'),
    resume: () => call('freeAi:resume'),
    cancel: () => call('freeAi:cancel'),
    remove: (input) => call('freeAi:remove', input),
    checkNewer: () => call('freeAi:checkNewer'),
    update: () => call('freeAi:update'),
    openPage: () => call('freeAi:openPage'),
    onChanged: (listener) => {
      const handler = (_event: IpcRendererEvent, status: FreeAiStatus) => listener(status);
      ipcRenderer.on('freeAi:changed', handler);
      return () => {
        ipcRenderer.removeListener('freeAi:changed', handler);
      };
    },
  },
  firstStart: {
    get: () => call('firstStart:get'),
    save: (input) => call('firstStart:save', input),
  },
  practice: {
    prepare: () => call('practice:prepare'),
    apply: () => call('practice:apply'),
    undo: () => call('practice:undo'),
    cleanup: () => call('practice:cleanup'),
  },
  preview: {
    page: (input) => call('preview:page', input),
  },
  links: {
    open: (input) => call('links:open', input),
  },
  chatFiles: {
    list: (input) => call('chatFiles:list', input),
    preview: (input) => call('chatFiles:preview', input),
    bytes: (input) => call('chatFiles:bytes', input),
    workspaceList: (input) => call('chatFiles:workspaceList', input),
    workspacePreview: (input) => call('chatFiles:workspacePreview', input),
    workspaceBytes: (input) => call('chatFiles:workspaceBytes', input),
    open: (input) => call('chatFiles:open', input),
    reveal: (input) => call('chatFiles:reveal', input),
    saveAs: (input) => call('chatFiles:saveAs', input),
    saveSnippet: (input) => call('chatFiles:saveSnippet', input),
    moveToLibrary: (input) => call('chatFiles:moveToLibrary', input),
    openInObsidian: (input) => call('chatFiles:openInObsidian', input),
    linked: (input) => call('chatFiles:linked', input),
  },
  vault: {
    info: () => call('vault:info'),
    cleanupInfo: () => call('vault:cleanupInfo'),
    setCleanup: (input) => call('vault:setCleanup', input),
    cleanupNow: () => call('vault:cleanupNow'),
    undoCleanup: () => call('vault:undoCleanup'),
    search: (input) => call('vault:search', input),
    read: (input) => call('vault:read', input),
    source: (input) => call('vault:source', input),
    save: (input) => call('vault:save', input),
    openInObsidian: (input) => call('vault:openInObsidian', input),
    reveal: (input) => call('vault:reveal', input),
    openClaude: (input) => call('vault:openClaude', input),
    editMemory: (input) => call('vault:editMemory', input),
    openSkillsFolder: () => call('vault:openSkillsFolder'),
    importClaudeExport: () => call('vault:importClaudeExport'),
  },
  research: {
    importGemini: (input) => call('research:importGemini', input),
    brief: (input) => call('research:brief', input),
    open: (input) => call('research:open', input),
  },
  search: {
    query: (input) => call('search:query', input),
    files: (input) => call('search:files', input),
  },
  notes: {
    list: (input) => call('notes:list', input),
    decide: (input) => call('notes:decide', input),
    add: (input) => call('notes:add', input),
  },
  data: {
    exportChat: (input) => call('data:exportChat', input),
    storage: () => call('data:storage'),
    cleanCopy: (input) => call('data:cleanCopy', input),
  },
  backup: {
    status: () => call('backup:status'),
    make: () => call('backup:make'),
    choose: () => call('backup:choose'),
    putBack: (input) => call('backup:putBack', input),
    work: () => call('backup:work'),
    forget: () => call('backup:forget'),
    seen: () => call('backup:seen'),
  },
  accounts: {
    list: (input) => call('accounts:list', input),
    add: (input) => call('accounts:add', input),
    rename: (input) => call('accounts:rename', input),
    remove: (input) => call('accounts:remove', input),
    setForNewChats: (input) => call('accounts:setForNewChats', input),
    openFolder: (input) => call('accounts:openFolder', input),
  },
  claudeAccounts: {
    list: (input) => call('claudeAccounts:list', input),
    add: (input) => call('claudeAccounts:add', input),
    remove: (input) => call('claudeAccounts:remove', input),
    setHelper: (input) => call('claudeAccounts:setHelper', input),
  },
  profile: {
    get: () => call('profile:get'),
    setName: (input) => call('profile:setName', input),
    choosePicture: () => call('profile:choosePicture'),
    removePicture: () => call('profile:removePicture'),
  },
  images: {
    settings: () => call('images:settings'),
    geminiModels: () => call('images:geminiModels'),
    setGeminiModel: (input) => call('images:setGeminiModel', input),
    setDailyLimit: (input) => call('images:setDailyLimit', input),
    chooseComfyFolder: () => call('images:chooseComfyFolder'),
    chooseWorkflow: () => call('images:chooseWorkflow'),
    useBuiltInWorkflow: () => call('images:useBuiltInWorkflow'),
    stopComfy: () => call('images:stopComfy'),
  },
  recording: {
    get: () => call('recording:get'),
    set: (input) => call('recording:set', input),
  },
  settings: {
    get: () => call('settings:get'),
    setDenyRules: (input) => call('settings:setDenyRules', input),
    setAlwaysAllowedFiles: (input) => call('settings:setAlwaysAllowedFiles', input),
    setDefaults: (input) => call('settings:setDefaults', input),
    setNewChatMode: (input) => call('settings:setNewChatMode', input),
    setNotices: (input) => call('settings:setNotices', input),
    setWhenPlanEmpty: (input) => call('settings:setWhenPlanEmpty', input),
    setToolEventLog: (input) => call('settings:setToolEventLog', input),
    setApiKey: (input) => call('settings:setApiKey', input),
    setTier2Cap: (input) => call('settings:setTier2Cap', input),
    setVaultExcluded: (input) => call('settings:setVaultExcluded', input),
    chooseVaultExcluded: () => call('settings:chooseVaultExcluded'),
    setProjectProfile: (input) => call('settings:setProjectProfile', input),
    setSimpleView: (input) => call('settings:setSimpleView', input),
  },
  mcp: {
    list: () => call('mcp:list'),
    save: (input) => call('mcp:save', input),
    remove: (input) => call('mcp:remove', input),
    setEnabled: (input) => call('mcp:setEnabled', input),
    test: (input) => call('mcp:test', input),
    probe: (input) => call('mcp:probe', input),
    oauthSignIn: (input) => call('mcp:oauthSignIn', input),
    oauthSignOut: (input) => call('mcp:oauthSignOut', input),
    registrySearch: (input) => call('mcp:registrySearch', input),
    setLabForClaude: (input) => call('mcp:setLabForClaude', input),
    labTools: () => call('lab:tools'),
  },
  providers: {
    status: (input) => call('providers:status', input),
    models: (input) => call('providers:models', input),
    limits: (input) => call('providers:limits', input),
    ask: (input) => call('providers:ask', input),
  },
  claude: {
    models: () => call('claude:models'),
    sessions: (input) => call('claude:sessions', input),
    importSession: (input) => call('claude:importSession', input),
  },
  remote: {
    status: () => call('remote:status'),
    setEnabled: (input) => call('remote:setEnabled', input),
    setListen: (input) => call('remote:setListen', input),
    setProxy: (input) => call('remote:setProxy', input),
    pair: (input) => call('remote:pair', input),
    revoke: (input) => call('remote:revoke', input),
  },
  browser: {
    status: () => call('browser:status'),
    setEnabled: (input) => call('browser:setEnabled', input),
    pairingCode: () => call('browser:pairingCode'),
    resetPairing: () => call('browser:resetPairing'),
    setSites: (input) => call('browser:setSites', input),
    showExtension: () => call('browser:showExtension'),
    extensionFolder: () => call('browser:extensionFolder'),
    pickElement: () => call('browser:pickElement'),
  },
  link: {
    status: () => call('link:status'),
    setEnabled: (input) => call('link:setEnabled', input),
    setListen: (input) => call('link:setListen', input),
    usePort: () => call('link:usePort'),
    pair: () => call('link:pair'),
    answerTyped: (input) => call('link:answerTyped', input),
    hideTyped: () => call('link:hideTyped'),
    onTyped: (listener) => {
      const fn = (_: unknown, view: TypedPairingView) => listener(view);
      ipcRenderer.on('link:typed', fn);
      return () => ipcRenderer.removeListener('link:typed', fn);
    },
    revoke: (input) => call('link:revoke', input),
    setApproveRemote: (input) => call('link:setApproveRemote', input),
    relay: () => call('link:relay'),
    setRelay: (input) => call('link:setRelay', input),
  },
  computers: {
    status: () => call('computers:status'),
    setSharing: (input) => call('computers:setSharing', input),
    invite: () => call('computers:invite'),
    cancelInvite: () => call('computers:cancelInvite'),
    approve: (input) => call('computers:approve', input),
    refuse: (input) => call('computers:refuse', input),
    removeReader: (input) => call('computers:removeReader', input),
    follow: (input) => call('computers:follow', input),
    unfollow: (input) => call('computers:unfollow', input),
    refresh: (input) => call('computers:refresh', input),
    onChanged: (listener) => {
      const handler = () => listener();
      ipcRenderer.on('computers:changed', handler);
      return () => {
        ipcRenderer.removeListener('computers:changed', handler);
      };
    },
  },
  account: {
    status: () => call('account:status'),
    signIn: () => call('account:signIn'),
    cancelSignIn: () => call('account:cancelSignIn'),
    signOut: () => call('account:signOut'),
  },
  edition: () => call('app:edition'),
  update: {
    status: () => call('update:status'),
    check: () => call('update:check'),
    install: (input) => call('update:install', input),
    work: () => call('update:work'),
    setAtQuit: (input) => call('update:setAtQuit', input),
    onChanged: (listener) => {
      const handler = (_event: IpcRendererEvent, status: UpdateStatus) => listener(status);
      ipcRenderer.on('update:changed', handler);
      return () => {
        ipcRenderer.removeListener('update:changed', handler);
      };
    },
  },
  aiSignIn: {
    ready: (input) => call('aiSignIn:ready', input),
    start: (input) => call('aiSignIn:start', input),
    status: (input) => call('aiSignIn:status', input),
    openAgain: (input) => call('aiSignIn:openAgain', input),
    copyLink: (input) => call('aiSignIn:copyLink', input),
    giveCode: (input) => call('aiSignIn:giveCode', input),
    check: (input) => call('aiSignIn:check', input),
    cancel: (input) => call('aiSignIn:cancel', input),
    openPage: (input) => call('aiSignIn:openPage', input),
    hello: (input) => call('aiSignIn:hello', input),
    addKey: (input) => call('aiSignIn:addKey', input),
    onChanged: (listener) => {
      const handler = (_event: IpcRendererEvent, status: SignInStatus) => listener(status);
      ipcRenderer.on('aiSignIn:changed', handler);
      return () => {
        ipcRenderer.removeListener('aiSignIn:changed', handler);
      };
    },
  },
  connections: {
    list: () => call('connections:list'),
    add: (input) => call('connections:add', input),
    update: (input) => call('connections:update', input),
    remove: (input) => call('connections:remove', input),
    check: (input) => call('connections:check', input),
    models: (input) => call('connections:models', input),
  },
  profiles: {
    list: () => call('profiles:list'),
    forNewChats: () => call('profiles:forNewChats'),
    setForNewChats: (input) => call('profiles:setForNewChats', input),
    add: (input) => call('profiles:add', input),
    update: (input) => call('profiles:update', input),
    remove: (input) => call('profiles:remove', input),
    reorder: (input) => call('profiles:reorder', input),
  },
  versions: {
    list: () => call('versions:list'),
    add: (input) => call('versions:add', input),
    update: (input) => call('versions:update', input),
    remove: (input) => call('versions:remove', input),
    reorder: (input) => call('versions:reorder', input),
  },
  crews: {
    list: () => call('crews:list'),
    save: (input) => call('crews:save', input),
    remove: (input) => call('crews:remove', input),
  },
  undo: {
    copying: () => call('undo:copying'),
    onCopying: (listener) => {
      const handler = (_event: IpcRendererEvent, now: FirstCopy[]) => listener(now);
      ipcRenderer.on('undo:copying', handler);
      return () => {
        ipcRenderer.removeListener('undo:copying', handler);
      };
    },
    startWithout: (input) => call('undo:startWithout', input),
    messages: (input) => call('undo:messages', input),
    files: (input) => call('undo:files', input),
    answer: (input) => call('undo:answer', input),
    lines: (input) => call('undo:lines', input),
    turns: (input) => call('undo:turns', input),
    plan: (input) => call('undo:plan', input),
    planTo: (input) => call('undo:planTo', input),
    beyond: (input) => call('undo:beyond', input),
    undo: (input) => call('undo:undo', input),
    undoTo: (input) => call('undo:undoTo', input),
    bringBack: (input) => call('undo:bringBack', input),
    finish: (input) => call('undo:finish', input),
    canUndo: (input) => call('undo:canUndo', input),
    notKept: (input) => call('undo:notKept', input),
    phoneList: (input) => call('undo:phoneList', input),
    phonePlan: (input) => call('undo:phonePlan', input),
    phoneUndo: (input) => call('undo:phoneUndo', input),
    promise: (input) => call('undo:promise', input),
    space: () => call('undo:space'),
    setLimits: (input) => call('undo:setLimits', input),
    forget: (input) => call('undo:forget', input),
    freeBig: () => call('undo:freeBig'),
    onChanged: (listener) => {
      const handler = (_event: IpcRendererEvent, message: { chatId: number; messageId: number }) => listener(message);
      ipcRenderer.on('undo:changed', handler);
      return () => {
        ipcRenderer.removeListener('undo:changed', handler);
      };
    },
  },
  locks: {
    list: () => call('locks:list'),
    get: (input) => call('locks:get', input),
    forceRelease: (input) => call('locks:forceRelease', input),
    onChanged: (listener) => {
      const handler = (_event: IpcRendererEvent, locks: ResourceLockSnapshot[]) => listener(locks);
      ipcRenderer.on('locks:changed', handler);
      return () => {
        ipcRenderer.removeListener('locks:changed', handler);
      };
    },
  },
  budgets: {
    tiers: () => call('budgets:tiers'),
    setTier: (input) => call('budgets:setTier', input),
    recheck: (input) => call('budgets:recheck', input),
    telemetry: (input) => call('budgets:telemetry', input),
    game: (input) => call('budgets:game', input),
    setGame: (input) => call('budgets:setGame', input),
  },
  orchestrator: {
    state: () => call('orchestrator:state'),
    saveRole: (input) => call('orchestrator:saveRole', input),
    removeRole: (input) => call('orchestrator:removeRole', input),
    setMatrix: (input) => call('orchestrator:setMatrix', input),
    setCrossReview: (input) => call('orchestrator:setCrossReview', input),
    preview: (input) => call('orchestrator:preview', input),
    delegate: (input) => call('orchestrator:delegate', input),
    setPaused: (input) => call('orchestrator:setPaused', input),
  },
  artworkVault: {
    listPacks: () => call('artworkVault:listPacks'),
    pickPack: () => call('artworkVault:pickPack'),
    installPack: (input) => call('artworkVault:installPack', input),
    removePack: (input) => call('artworkVault:removePack', input),
    facets: () => call('artworkVault:facets'),
    search: (input) => call('artworkVault:search', input),
    thumbnail: (input) => call('artworkVault:thumbnail', input),
    modelData: (input) => call('artworkVault:modelData', input),
    stageToGame: (input) => call('artworkVault:stageToGame', input),
    openShared: () => call('artworkVault:openShared'),
    listProjectAssets: (input) => call('artworkVault:listProjectAssets', input),
    projectMedia: (input) => call('artworkVault:projectMedia', input),
    assetUses: (input) => call('artworkVault:assetUses', input),
    copyToProject: (input) => call('artworkVault:copyToProject', input),
    showInFolder: (input) => call('artworkVault:showInFolder', input),
  },
  catalog: {
    status: () => call('catalog:status'),
    search: (input) => call('catalog:search', input),
    add: (input) => call('catalog:add', input),
  },
  createStudio: {
    providers: () => call('createStudio:providers'),
    setProviderKey: (input) => call('createStudio:setProviderKey', input),
    getSpendCap: (input) => call('createStudio:getSpendCap', input),
    setSpendCap: (input) => call('createStudio:setSpendCap', input),
    listJobs: (input) => call('createStudio:listJobs', input),
    requestJob: (input) => call('createStudio:requestJob', input),
    approveJob: (input) => call('createStudio:approveJob', input),
    denyJob: (input) => call('createStudio:denyJob', input),
    makePicture: (input) => call('createStudio:makePicture', input),
  },
  running: {
    find: (input) => call('running:find', input),
    show: (input) => call('running:show', input),
    place: (input) => call('running:place', input),
    cover: (input) => call('running:cover', input),
    again: (input) => call('running:again', input),
    enter: (input) => call('running:enter', input),
    pick: (input) => call('running:pick', input),
    stopPick: (input) => call('running:stopPick', input),
    picture: (input) => call('running:picture', input),
    openOutside: (input) => call('running:openOutside', input),
    close: (input) => call('running:close', input),
    onState: (listener) => {
      const handler = (_event: IpcRendererEvent, state: PreviewState) => listener(state);
      ipcRenderer.on('running:state', handler);
      return () => {
        ipcRenderer.removeListener('running:state', handler);
      };
    },
  },
  android: {
    status: () => call('android:status'),
    refresh: () => call('android:refresh'),
    startEmulator: (input) => call('android:startEmulator', input),
    stopEmulator: (input) => call('android:stopEmulator', input),
    startStream: (input) => call('android:startStream', input),
    stopStream: () => call('android:stopStream'),
    touch: (input) => call('android:touch', input),
    swipe: (input) => call('android:swipe', input),
    key: (input) => call('android:key', input),
    text: (input) => call('android:text', input),
    rotate: (input) => call('android:rotate', input),
    screenshot: (input) => call('android:screenshot', input),
    attachScreenshot: (input) => call('android:attachScreenshot', input),
    logcat: (input) => call('android:logcat', input),
    clearLogcat: (input) => call('android:clearLogcat', input),
    pickApk: () => call('android:pickApk'),
    installApk: (input) => call('android:installApk', input),
    launchApp: (input) => call('android:launchApp', input),
    stopApp: (input) => call('android:stopApp', input),
    setBridgeEnabled: (input) => call('android:setBridgeEnabled', input),
    onFrame: (listener) => {
      const handler = (_event: IpcRendererEvent, frame: AndroidFrameEvent) => listener(frame);
      ipcRenderer.on('android:frame', handler);
      return () => {
        ipcRenderer.removeListener('android:frame', handler);
      };
    },
  },
  terminal: {
    shells: () => call('terminal:shells'),
    list: (input) => call('terminal:list', input),
    open: (input) => call('terminal:open', input),
    attach: (input) => call('terminal:attach', input),
    write: (input) => call('terminal:write', input),
    resize: (input) => call('terminal:resize', input),
    drawn: (input) => call('terminal:drawn', input),
    close: (input) => call('terminal:close', input),
    onEvent: (listener) => {
      const handler = (_event: IpcRendererEvent, event: TerminalEvent) => listener(event);
      ipcRenderer.on('terminal:event', handler);
      return () => {
        ipcRenderer.removeListener('terminal:event', handler);
      };
    },
  },
  roblox: {
    state: (input) => call('roblox:state', input),
    look: (input) => call('roblox:look', input),
    enable: (input) => call('roblox:enable', input),
    disable: (input) => call('roblox:disable', input),
    knowledge: (input) => call('roblox:knowledge', input),
    addKnowledge: (input) => call('roblox:addKnowledge', input),
  },
  knowledge: {
    map: (input) => call('knowledge:map', input),
    topics: (input) => call('knowledge:topics', input),
    search: (input) => call('knowledge:search', input),
    read: (input) => call('knowledge:read', input),
  },
  games: {
    status: (input) => call('games:status', input),
    running: () => call('games:running'),
    log: (input) => call('games:log', input),
    words: (input) => call('games:words', input),
    run: (input) => call('games:run', input),
    stop: (input) => call('games:stop', input),
    proofs: (input) => call('games:proofs', input),
    proofWord: (input) => call('games:proofWord', input),
    proofClose: (input) => call('games:proofClose', input),
    proofPicture: (input) => call('games:proofPicture', input),
    setAuto: (input) => call('games:setAuto', input),
    setTests: (input) => call('games:setTests', input),
    pickEngine: (input) => call('games:pickEngine', input),
    onChanged: (listener) => {
      const handler = (_event: IpcRendererEvent, projectId: number) => listener(projectId);
      ipcRenderer.on('games:changed', handler);
      return () => {
        ipcRenderer.removeListener('games:changed', handler);
      };
    },
  },
  verification: {
    onChanged: (listener) => {
      const receive = (_event: IpcRendererEvent, projectId: number) => listener(projectId);
      ipcRenderer.on('verification:changed', receive);
      return () => {
        ipcRenderer.removeListener('verification:changed', receive);
      };
    },
    preview: (input) => call('verification:preview', input),
    run: (input) => call('verification:run', input),
    runs: (input) => call('verification:runs', input),
    stop: (input) => call('verification:stop', input),
    dismiss: (input) => call('verification:dismiss', input),
  },
  gameStudio: {
    statuses: () => call('gameStudio:statuses'),
    status: (input) => call('gameStudio:status', input),
    preview: (input) => call('gameStudio:preview', input),
    apply: (input) => call('gameStudio:apply', input),
    history: (input) => call('gameStudio:history', input),
    rollback: (input) => call('gameStudio:rollback', input),
    later: (input) => call('gameStudio:later', input),
    onChanged: (listener) => {
      const handler = (_event: IpcRendererEvent, projectId: number) => listener(projectId);
      ipcRenderer.on('gameStudio:changed', handler);
      return () => {
        ipcRenderer.removeListener('gameStudio:changed', handler);
      };
    },
  },
  quickAsk: {
    getSettings: () => call('quickAsk:getSettings'),
    setSettings: (input) => call('quickAsk:setSettings', input),
    open: () => call('quickAsk:open'),
    hide: () => call('quickAsk:hide'),
    targets: () => call('quickAsk:targets'),
    startCapture: () => call('quickAsk:startCapture'),
    paste: () => call('quickAsk:paste'),
    snipData: () => call('quickAsk:snipData'),
    snipComplete: (input) => call('quickAsk:snipComplete', input),
    submit: (input) => call('quickAsk:submit', input),
    openChat: (input) => call('quickAsk:openChat', input),
    sentAs: (input) => call('quickAsk:sentAs', input),
    onShown: (listener) => {
      const handler = () => listener();
      ipcRenderer.on('quickAsk:shown', handler);
      return () => {
        ipcRenderer.removeListener('quickAsk:shown', handler);
      };
    },
    onFocusChat: (listener) => {
      const handler = (_event: IpcRendererEvent, payload: { chatId: number }) => listener(payload.chatId);
      ipcRenderer.on('quickAsk:focusChat', handler);
      return () => {
        ipcRenderer.removeListener('quickAsk:focusChat', handler);
      };
    },
  },
  asks: {
    onAsk: (listener) => {
      const handler = (_event: IpcRendererEvent, ask: AppAsk) => listener(ask);
      ipcRenderer.on('app:ask', handler);
      return () => {
        ipcRenderer.removeListener('app:ask', handler);
      };
    },
    seen: (input) => call('asks:seen', input),
    answer: (input) => call('asks:answer', input),
  },
  setup: {
    state: () => call('setup:state'),
    markDone: (input) => call('setup:markDone', input),
    detectClients: (input) => call('setup:detectClients', input),
    pasteText: (input) => call('setup:pasteText', input),
    connectClient: (input) => call('setup:connectClient', input),
    proposals: () => call('setup:proposals'),
    decideProposal: (input) => call('setup:decideProposal', input),
  },
};

contextBridge.exposeInMainWorld('switchboard', api);

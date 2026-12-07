// The only bridge between the sandboxed renderer and the main process: named functions, one IPC
// channel each. The main process validates every input (electron/ipc/contract.ts).
import { contextBridge, ipcRenderer, webUtils, type IpcRendererEvent } from 'electron';
import type { ChatEventEnvelope, NightportApi } from './shared/types';

const call = (channel: string, input?: unknown) => ipcRenderer.invoke(channel, input);

const api: NightportApi = {
  app: {
    info: () => call('app:info'),
    openDataFolder: () => call('app:openDataFolder'),
    openClaudeUsage: () => call('app:openClaudeUsage'),
    edit: (input) => call('app:edit', input),
    openFolder: () => call('app:openFolder'),
  },
  projects: {
    list: () => call('projects:list'),
    pickFolder: () => call('projects:pickFolder'),
    add: (input) => call('projects:add', input),
    remove: (input) => call('projects:remove', input),
    move: (input) => call('projects:move', input),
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
    move: (input) => call('projectFolders:move', input),
  },
  chats: {
    list: (input) => call('chats:list', input),
    setStarred: (input) => call('chats:setStarred', input),
    openIn: (input) => call('chats:openIn', input),
    commands: (input) => call('chats:commands', input),
    openPath: (input) => call('chats:openPath', input),
    openLink: (input) => call('chats:openLink', input),
    markOpened: (input) => call('chats:markOpened', input),
    setListFolder: (input) => call('chats:setListFolder', input),
    place: (input) => call('chats:place', input),
    retarget: (input) => call('chats:retarget', input),
    helpers: (input) => call('chats:helpers', input),
    pinned: () => call('chats:pinned'),
    activity: () => call('chats:activity'),
    create: (input) => call('chats:create', input),
    rename: (input) => call('chats:rename', input),
    setProfile: (input) => call('chats:setProfile', input),
    archive: (input) => call('chats:archive', input),
    archiveCheck: (input) => call('chats:archiveCheck', input),
    snapshot: (input) => call('chats:snapshot', input),
    messagePage: (input) => call('chats:messagePage', input),
    workspaceAccess: (input) => call('chats:workspaceAccess', input),
    setWorkspaceAccess: (input) => call('chats:setWorkspaceAccess', input),
    send: (input) => call('chats:send', input),
    archived: () => call('chats:archived'),
    restore: (input) => call('chats:restore', input),
    deleteForever: (input) => call('chats:deleteForever', input),
    discardIfEmpty: (input) => call('chats:discardIfEmpty', input),
    sendNow: (input) => call('chats:sendNow', input),
    editResend: (input) => call('chats:editResend', input),
    retry: (input) => call('chats:retry', input),
    queueEdit: (input) => call('chats:queueEdit', input),
    queueRemove: (input) => call('chats:queueRemove', input),
    queueSendNow: (input) => call('chats:queueSendNow', input),
    queueSendNext: (input) => call('chats:queueSendNext', input),
    interrupt: (input) => call('chats:interrupt', input),
    answerPermission: (input) => call('chats:answerPermission', input),
    setOptions: (input) => call('chats:setOptions', input),
    rewind: (input) => call('chats:rewind', input),
    setPaused: (input) => call('chats:setPaused', input),
    sendHeld: (input) => call('chats:sendHeld', input),
    setRole: (input) => call('chats:setRole', input),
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
  },
  huddle: {
    start: (input) => call('huddle:start', input),
    startChat: (input) => call('huddle:startChat', input),
    say: (input) => call('huddle:say', input),
    continue: (input) => call('huddle:continue', input),
    stop: (input) => call('huddle:stop', input),
    delete: (input) => call('huddle:delete', input),
    pause: (input) => call('huddle:pause', input),
    resume: (input) => call('huddle:resume', input),
    extend: (input) => call('huddle:extend', input),
    stopMember: (input) => call('huddle:stopMember', input),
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
    snapshot: () => call('graph:snapshot'),
    activity: () => call('brain:activity'),
    assistantInfo: () => call('brain:info'),
    ask: (input) => call('brain:ask', input),
    node: (input) => call('graph:node', input),
    brief: (input) => call('graph:brief', input),
    reveal: (input) => call('graph:reveal', input),
  },
  skills: {
    list: () => call('skills:list'),
    refreshClaude: () => call('skills:refreshClaude'),
    create: (input) => call('skills:create', input),
  },
  usage: {
    report: () => call('usage:report'),
    plan: (input) => call('usage:plan', input),
    summary: (input) => call('usage:summary', input),
    account: (input) => call('usage:account', input),
    accountCached: (input) => call('usage:accountCached', input),
  },
  tasks: {
    list: () => call('tasks:list'),
    stop: (input) => call('tasks:stop', input),
    clearFinished: () => call('tasks:clearFinished'),
  },
  git: {
    status: (input) => call('git:status', input),
    diffStat: (input) => call('git:diffStat', input),
    projectDiffStat: (input) => call('git:projectDiffStat', input),
    diff: (input) => call('git:diff', input),
    stage: (input) => call('git:stage', input),
    discard: (input) => call('git:discard', input),
    commit: (input) => call('git:commit', input),
    draftMessage: (input) => call('git:draftMessage', input),
    mergeBack: (input) => call('git:mergeBack', input),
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
    unsent: (input) => call('attachments:unsent', input),
    remove: (input) => call('attachments:remove', input),
  },
  voice: {
    get: () => call('voice:get'),
    set: (input) => call('voice:set', input),
    transcribe: (input) => call('voice:transcribe', input),
  },
  preview: {
    page: (input) => call('preview:page', input),
  },
  chatFiles: {
    list: (input) => call('chatFiles:list', input),
    preview: (input) => call('chatFiles:preview', input),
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
    brief: (input) => call('research:brief', input),
    open: (input) => call('research:open', input),
  },
  search: {
    query: (input) => call('search:query', input),
  },
  notes: {
    list: (input) => call('notes:list', input),
    decide: (input) => call('notes:decide', input),
    add: (input) => call('notes:add', input),
  },
  data: {
    exportChat: (input) => call('data:exportChat', input),
    backup: () => call('data:backup'),
  },
  claudeAccounts: {
    list: (input) => call('claudeAccounts:list', input),
    add: (input) => call('claudeAccounts:add', input),
    remove: (input) => call('claudeAccounts:remove', input),
    signIn: (input) => call('claudeAccounts:signIn', input),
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
  settings: {
    get: () => call('settings:get'),
    setDenyRules: (input) => call('settings:setDenyRules', input),
    setAlwaysAllowedFiles: (input) => call('settings:setAlwaysAllowedFiles', input),
    setDefaults: (input) => call('settings:setDefaults', input),
    setToolEventLog: (input) => call('settings:setToolEventLog', input),
    setApiKey: (input) => call('settings:setApiKey', input),
    setTier2Cap: (input) => call('settings:setTier2Cap', input),
    setVaultExcluded: (input) => call('settings:setVaultExcluded', input),
  },
  mcp: {
    list: () => call('mcp:list'),
    save: (input) => call('mcp:save', input),
    remove: (input) => call('mcp:remove', input),
    setEnabled: (input) => call('mcp:setEnabled', input),
    test: (input) => call('mcp:test', input),
    setLabForClaude: (input) => call('mcp:setLabForClaude', input),
    labTools: () => call('lab:tools'),
  },
  providers: {
    status: () => call('providers:status'),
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
  },
  link: {
    status: () => call('link:status'),
    setEnabled: (input) => call('link:setEnabled', input),
    setListen: (input) => call('link:setListen', input),
    pair: () => call('link:pair'),
    revoke: (input) => call('link:revoke', input),
  },
  edition: () => call('app:edition'),
  update: {
    status: () => call('update:status'),
    check: () => call('update:check'),
    install: () => call('update:install'),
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
    add: (input) => call('profiles:add', input),
    update: (input) => call('profiles:update', input),
    remove: (input) => call('profiles:remove', input),
    reorder: (input) => call('profiles:reorder', input),
  },
  crews: {
    list: () => call('crews:list'),
    save: (input) => call('crews:save', input),
    remove: (input) => call('crews:remove', input),
  },
  quickAsk: {
    getSettings: () => call('quickAsk:getSettings'),
    setSettings: (input) => call('quickAsk:setSettings', input),
    open: () => call('quickAsk:open'),
    hide: () => call('quickAsk:hide'),
    targets: () => call('quickAsk:targets'),
    startCapture: () => call('quickAsk:startCapture'),
    snipData: () => call('quickAsk:snipData'),
    snipComplete: (input) => call('quickAsk:snipComplete', input),
    submit: (input) => call('quickAsk:submit', input),
    openChat: (input) => call('quickAsk:openChat', input),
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
};

contextBridge.exposeInMainWorld('switchboard', api);

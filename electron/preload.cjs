// The only way the page reaches the system (RFC 0002): a fixed list of calls, no general channel.
const { contextBridge, ipcRenderer } = require('electron')

function listen(channel) {
  return (callback) => {
    const handler = (_event, payload) => callback(payload)
    ipcRenderer.on(channel, handler)
    return () => ipcRenderer.removeListener(channel, handler)
  }
}

const invoke = (channel) => (...args) => ipcRenderer.invoke(channel, ...args)

contextBridge.exposeInMainWorld('eloterm', {
  platform: process.platform,
  host: {
    request: invoke('host:request'),
    onEvent: listen('host:event'),
  },
  settings: {
    get: invoke('settings:get'),
    update: invoke('settings:update'),
    onChange: listen('settings:changed'),
  },
  workspace: { save: invoke('workspace:save') },
  profiles: { sshHosts: invoke('profiles:ssh-hosts') },
  machines: {
    list: invoke('machines:list'),
    status: invoke('machines:status'),
    open: invoke('machines:open'),
    close: invoke('machines:close'),
  },
  workspaces: {
    list: invoke('workspaces:list'),
    save: invoke('workspaces:save'),
    delete: invoke('workspaces:delete'),
    onChange: listen('workspaces:changed'),
  },
  secrets: { set: invoke('secrets:set'), has: invoke('secrets:has') },
  app: {
    info: invoke('app:info'),
    openExternal: invoke('app:open-external'),
    notify: invoke('app:notify'),
    endAllSessions: invoke('app:end-all-sessions'),
    popupMenu: invoke('app:popup-menu'),
    onTheme: listen('app:theme'),
    onMenu: listen('menu:action'),
  },
  updates: {
    state: invoke('updates:state'),
    check: invoke('updates:check'),
    install: invoke('updates:install'),
    onState: listen('updates:state'),
  },
  history: {
    search: invoke('history:search'),
    delete: invoke('history:delete'),
    clear: invoke('history:clear'),
    importSources: invoke('history:import-sources'),
    import: invoke('history:import'),
  },
  git: {
    status: invoke('git:status'),
    diff: invoke('git:diff'),
    conflicts: invoke('git:conflicts'),
    resolveBlock: invoke('git:resolve-block'),
    action: invoke('git:action'),
    pullRequest: invoke('git:pull-request'),
    createPullRequest: invoke('git:create-pull-request'),
    connectHost: invoke('git:connect-host'),
    disconnectHost: invoke('git:disconnect-host'),
    hostStatus: invoke('git:host-status'),
    onDeviceCode: listen('git:device-code'),
  },
  ai: {
    providers: invoke('ai:providers'),
    preview: invoke('ai:preview'),
    ask: invoke('ai:ask'),
    cancel: invoke('ai:cancel'),
    testProvider: invoke('ai:test-provider'),
    detectLocal: invoke('ai:detect-local'),
    startAgent: invoke('ai:agent-start'),
    approve: invoke('ai:agent-approve'),
    stopAgent: invoke('ai:agent-stop'),
    mcpStatus: invoke('ai:mcp-status'),
    agents: invoke('ai:agents'),
    agentHistory: invoke('ai:agent-history'),
    mcpServerCommand: invoke('ai:mcp-server-command'),
    skills: invoke('ai:skills'),
    conversations: invoke('ai:conversations'),
    deleteConversation: invoke('ai:conversation-delete'),
    onEvent: listen('ai:event'),
  },
  account: {
    status: invoke('account:status'),
    providers: invoke('account:providers'),
    signIn: invoke('account:sign-in'),
    signInWithCode: invoke('account:sign-in-device'),
    link: invoke('account:link'),
    unlink: invoke('account:unlink'),
    devices: invoke('account:devices'),
    revokeDevice: invoke('account:revoke-device'),
    signOut: invoke('account:sign-out'),
    deleteAccount: invoke('account:delete'),
    onEvent: listen('account:event'),
  },
  sync: {
    status: invoke('sync:status'),
    enable: invoke('sync:enable'),
    disable: invoke('sync:disable'),
    now: invoke('sync:now'),
    recoveryKey: invoke('sync:recovery-key'),
    useRecoveryKey: invoke('sync:use-recovery-key'),
    createPairingCode: invoke('sync:create-pairing-code'),
    usePairingCode: invoke('sync:use-pairing-code'),
    remoteStatus: invoke('sync:remote-status'),
    pairDevice: invoke('sync:pair-device'),
    cancelPairing: invoke('sync:cancel-pairing'),
    setRemote: invoke('sync:set-remote'),
    approveViewer: invoke('sync:approve-viewer'),
    denyViewer: invoke('sync:deny-viewer'),
    revokeViewer: invoke('sync:revoke-viewer'),
    onEvent: listen('sync:event'),
  },
})

// Renderer ile main process arasındaki güvenli köprü.
// Tüm IPC çağrıları buradan tek bir window.api objesi olarak expose edilir.

const { contextBridge, ipcRenderer } = require('electron');

const invoke = (channel, payload) => ipcRenderer.invoke(channel, payload);

contextBridge.exposeInMainWorld('api', {
  // ---- Kategori ----
  categories: {
    list: () => invoke('categories:list'),
    add: (name, description) => invoke('categories:add', { name, description }),
    edit: (oldName, newName, description) => invoke('categories:edit', { oldName, newName, description }),
    remove: (name, deleteFiles) => invoke('categories:remove', { name, deleteFiles }),
  },

  // ---- Profiller ----
  profiles: {
    list: (category) => invoke('profiles:list', { category }),
    scan: (category) => invoke('profiles:scan', { category }),
    remove: (category, username, deleteFiles) => invoke('profiles:remove', { category, username, deleteFiles }),
    open: (category, username, { sessionCheck, autoRelogin } = {}) =>
      invoke('profiles:open', { category, username, sessionCheck, autoRelogin }),
    openBulk: (category, usernames, { sessionCheck, autoRelogin, batchSize, autoCloseSeconds } = {}) =>
      invoke('profiles:openBulk', { category, usernames, sessionCheck, autoRelogin, batchSize, autoCloseSeconds }),
    removeBulk: (category, usernames) =>
      invoke('profiles:removeBulk', { category, usernames }),
  },

  // ---- Hesap dosyası ----
  accounts: {
    pickFile: () => invoke('accounts:pickFile'),
    preview: (filePath) => invoke('accounts:preview', { filePath }),
  },

  // ---- Tarayıcı operasyonları ----
  browser: {
    createProfileForAccount: (category, accountLine) =>
      invoke('browser:createProfileForAccount', { category, accountLine }),
    createProfilesFromFile: (category, filePath, batchSize, reelsCheckVideoPath) =>
      invoke('browser:createProfilesFromFile', { category, filePath, batchSize, reelsCheckVideoPath }),
  },

  // ---- Güncelleme (MSI kurulum — electron-updater) ----
  update: {
    getVersion: () => invoke('update:getVersion'),
    check: () => invoke('update:check'),
    download: () => invoke('update:download'),
    install: () => invoke('update:install'),
    onStatus: (cb) => {
      const handler = (_e, payload) => cb(payload);
      ipcRenderer.on('update:status', handler);
      return () => ipcRenderer.removeListener('update:status', handler);
    },
  },

  // ---- Sistem ----
  system: {
    openExternal: (url) => invoke('system:openExternal', { url }),
    showItemInFolder: (path) => invoke('system:showItemInFolder', { path }),
    getBaseDir: () => invoke('system:getBaseDir'),
    readTextFile: (filePath) => invoke('system:readTextFile', { filePath }),
    pickTextFile: (title) => invoke('system:pickTextFile', { title }),
  },

  // ---- Profil üzeri toplu operasyonlar ----
  ops: {
    pickVideo: () => invoke('ops:pickVideo'),
    pickPhoto: () => invoke('ops:pickPhoto'),
    uploadVideoBatch: (category, usernames, videoPath, description, batchSize) =>
      invoke('ops:uploadVideoBatch', { category, usernames, videoPath, description, batchSize }),
    changeProfilePicBatch: (category, usernames, photoPath, batchSize) =>
      invoke('ops:changeProfilePicBatch', { category, usernames, photoPath, batchSize }),
  },

  // ---- instagram-private-api ----
  insta: {
    pickAccountsFile: () => invoke('insta:pickAccountsFile'),
    runProfileEdit: (category, accountsFile, tasks, batchSize) =>
      invoke('insta:runProfileEdit', { category, accountsFile, tasks, batchSize }),
    clearBioLinks: (category, accountsFile, batchSize) =>
      invoke('insta:clearBioLinks', { category, accountsFile, batchSize }),
  },

  // ---- Toplu profile düzenleme (saved profiller üzerinde) ----
  bulk: {
    bio: (category, usernames, newBio, batchSize) =>
      invoke('bulk:bio', { category, usernames, newBio, batchSize }),
    fullName: (category, usernames, newFullName, batchSize) =>
      invoke('bulk:fullName', { category, usernames, newFullName, batchSize }),
    username: (category, mapping, batchSize) =>
      invoke('bulk:username', { category, mapping, batchSize }),
    nameAndUsername: (category, mapping, batchSize) =>
      invoke('bulk:nameAndUsername', { category, mapping, batchSize }),
  },

  // ---- Cookie ile login ----
  cookie: {
    pickFile: () => invoke('cookie:pickFile'),
    preview: (filePath) => invoke('cookie:preview', { filePath }),
    runBatch: (category, filePath, batchSize) =>
      invoke('cookie:runBatch', { category, filePath, batchSize }),
  },

  // ---- Story like + Reels warning ----
  story: {
    pickTargetsFile: () => invoke('story:pickTargetsFile'),
    loadTargets: (filePath) => invoke('story:loadTargets', { filePath }),
    runBatch: (category, usernames, targetsFile, batchSize) =>
      invoke('story:runBatch', { category, usernames, targetsFile, batchSize }),
  },
  reels: {
    runWarningCheck: (category, usernames, videoPath, batchSize) =>
      invoke('reels:runWarningCheck', { category, usernames, videoPath, batchSize }),
  },

  // ---- Migrasyon (Python eski profillerine _account_meta.json yaz) ----
  migrate: {
    pickAccountsFile: () => invoke('migrate:pickAccountsFile'),
    run: (category, accountsFile) => invoke('migrate:run', { category, accountsFile }),
  },

  // ---- Ayrı log pencereleri ----
  logs: {
    operations: () => invoke('logs:operations'),
    listOpen: () => invoke('logs:listOpen'),
    open: (operation) => invoke('logs:open', { operation }),
    close: (operation) => invoke('logs:close', { operation }),
    isOpen: (operation) => invoke('logs:isOpen', { operation }),
  },

  // ---- Scheduler ----
  sched: {
    pickVideo: () => invoke('sched:pickVideo'),
    list: (category) => invoke('sched:list', { category }),
    add: (category, date, times, videoPath, caption) =>
      invoke('sched:add', { category, date, times, videoPath, caption }),
    remove: (category, id) => invoke('sched:remove', { category, id }),
    toggle: (category, id) => invoke('sched:toggle', { category, id }),
    start: () => invoke('sched:start'),
    stop: () => invoke('sched:stop'),
    status: () => invoke('sched:status'),
  },

  // ---- Log akışı ----
  onLog: (handler) => {
    const wrapped = (_e, entry) => handler(entry);
    ipcRenderer.on('log:entry', wrapped);
    return () => ipcRenderer.removeListener('log:entry', wrapped);
  },
});

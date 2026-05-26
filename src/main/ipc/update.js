const {
  checkForUpdates,
  downloadUpdate,
  quitAndInstall,
  getAppVersion,
  isUpdaterEnabled,
} = require('../updater');

module.exports = function registerUpdateIpc(ipc) {
  ipc.handle('update:getVersion', async () => ({
    version: getAppVersion(),
    enabled: isUpdaterEnabled(),
  }));

  ipc.handle('update:check', async () => checkForUpdates());

  ipc.handle('update:download', async () => downloadUpdate());

  ipc.handle('update:install', async () => {
    quitAndInstall();
    return { ok: true };
  });
};

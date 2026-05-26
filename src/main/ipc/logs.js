const { openLogWindow, closeLogWindow, isOpen, listOpen, OPERATION_TITLES } = require('../logWindowManager');

module.exports = function registerLogIpc(ipc) {
  ipc.handle('logs:operations', async () => Object.entries(OPERATION_TITLES).map(([id, title]) => ({ id, title })));
  ipc.handle('logs:listOpen', async () => listOpen());
  ipc.handle('logs:open', async (_e, { operation }) => {
    await openLogWindow(operation);
    return { ok: true };
  });
  ipc.handle('logs:close', async (_e, { operation }) => {
    closeLogWindow(operation);
    return { ok: true };
  });
  ipc.handle('logs:isOpen', async (_e, { operation }) => isOpen(operation));
};

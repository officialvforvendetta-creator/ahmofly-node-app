// Scheduler IPC'leri.

const { dialog } = require('electron');
const store = require('../../scheduler/store');
const engine = require('../../scheduler/engine');

module.exports = function registerSchedulerIpc(ipc, getWindow) {
  ipc.handle('sched:pickVideo', async () => {
    const win = getWindow();
    const res = await dialog.showOpenDialog(win, {
      title: 'Planlanacak video',
      filters: [{ name: 'Video', extensions: ['mp4', 'mov', 'webm', 'mkv'] }, { name: 'Tümü', extensions: ['*'] }],
      properties: ['openFile'],
    });
    if (res.canceled || res.filePaths.length === 0) return null;
    return res.filePaths[0];
  });

  ipc.handle('sched:list', async (_e, { category }) => {
    if (category) return store.listByCategory(category);
    return store.loadAll();
  });
  ipc.handle('sched:add', async (_e, { category, date, times, videoPath, caption }) => {
    return store.addSchedule(category, { date, times, videoPath, caption });
  });
  ipc.handle('sched:remove', async (_e, { category, id }) => store.removeSchedule(category, id));
  ipc.handle('sched:toggle', async (_e, { category, id }) => store.toggleSchedule(category, id));

  ipc.handle('sched:start', async () => ({ started: engine.start(), running: engine.isRunning() }));
  ipc.handle('sched:stop', async () => ({ stopped: engine.stop(), running: engine.isRunning() }));
  ipc.handle('sched:status', async () => ({ running: engine.isRunning() }));
};

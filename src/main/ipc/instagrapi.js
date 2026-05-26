// instagram-private-api üzerinden çalışan IPC handler'ları.

const { dialog } = require('electron');
const fs = require('fs').promises;
const { runInstagrapiBatch, runClearBioLinks } = require('../../instagrapi/runner');

module.exports = function registerInstagrapiIpc(ipc, getWindow) {
  ipc.handle('insta:pickAccountsFile', async () => {
    const win = getWindow();
    const res = await dialog.showOpenDialog(win, {
      title: 'Hesap dosyası seç',
      filters: [{ name: 'Metin', extensions: ['txt'] }, { name: 'Tümü', extensions: ['*'] }],
      properties: ['openFile'],
    });
    if (res.canceled || res.filePaths.length === 0) return null;
    return res.filePaths[0];
  });

  ipc.handle('insta:runProfileEdit', async (_e, { category, accountsFile, tasks, batchSize }) => {
    if (!category) throw new Error('Kategori seçilmedi');
    if (!accountsFile) throw new Error('Hesap dosyası seçilmedi');
    const text = await fs.readFile(accountsFile, 'utf8');
    const lines = text.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
    return runInstagrapiBatch({ category, accountLines: lines, tasks: tasks || {}, batchSize: Number(batchSize) || 6 });
  });

  ipc.handle('insta:clearBioLinks', async (_e, { category, accountsFile, batchSize }) => {
    if (!category) throw new Error('Kategori seçilmedi');
    if (!accountsFile) throw new Error('Hesap dosyası seçilmedi');
    const text = await fs.readFile(accountsFile, 'utf8');
    const lines = text.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
    return runClearBioLinks({ category, accountLines: lines, batchSize: Number(batchSize) || 6 });
  });
};

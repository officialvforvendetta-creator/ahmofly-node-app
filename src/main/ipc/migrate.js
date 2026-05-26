const { dialog } = require('electron');
const { migrateCategoryMetadata } = require('../../core/migrate');

module.exports = function registerMigrateIpc(ipc, getWindow) {
  ipc.handle('migrate:pickAccountsFile', async () => {
    const win = getWindow();
    const res = await dialog.showOpenDialog(win, {
      title: 'Eski hesap dosyası (opsiyonel)',
      filters: [{ name: 'Metin', extensions: ['txt'] }, { name: 'Tümü', extensions: ['*'] }],
      properties: ['openFile'],
    });
    if (res.canceled || res.filePaths.length === 0) return null;
    return res.filePaths[0];
  });

  ipc.handle('migrate:run', async (_e, { category, accountsFile }) => {
    if (!category) throw new Error('Kategori seçilmedi');
    return migrateCategoryMetadata(category, accountsFile || null);
  });
};

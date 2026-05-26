const { dialog } = require('electron');
const { readAccountsFile, parseAccountLine } = require('../../core/accountFile');

module.exports = function registerAccountIpc(ipc, getWindow) {
  ipc.handle('accounts:pickFile', async () => {
    const win = getWindow();
    const res = await dialog.showOpenDialog(win, {
      title: 'Hesap dosyasını seç',
      filters: [
        { name: 'Metin dosyaları', extensions: ['txt'] },
        { name: 'Tümü', extensions: ['*'] },
      ],
      properties: ['openFile'],
    });
    if (res.canceled || res.filePaths.length === 0) return null;
    return res.filePaths[0];
  });

  ipc.handle('accounts:preview', async (_e, { filePath }) => {
    const accounts = await readAccountsFile(filePath);
    return accounts;
  });
};

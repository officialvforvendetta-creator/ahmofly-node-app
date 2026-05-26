// Cookie login IPC'leri.

const { dialog } = require('electron');
const fsp = require('fs').promises;
const { runCookieBatch, parseCookieAccountLine, splitCookieFileContent } = require('../../browser/cookieLogin');

module.exports = function registerCookieIpc(ipc, getWindow) {
  ipc.handle('cookie:pickFile', async () => {
    const win = getWindow();
    const res = await dialog.showOpenDialog(win, {
      title: 'Cookie dosyası seç',
      filters: [{ name: 'Metin', extensions: ['txt'] }, { name: 'Tümü', extensions: ['*'] }],
      properties: ['openFile'],
    });
    if (res.canceled || res.filePaths.length === 0) return null;
    return res.filePaths[0];
  });

  ipc.handle('cookie:preview', async (_e, { filePath }) => {
    const text = await fsp.readFile(filePath, 'utf8');
    return splitCookieFileContent(text).map(parseCookieAccountLine).filter(Boolean);
  });

  ipc.handle('cookie:runBatch', async (_e, { category, filePath, batchSize }) => {
    if (!category) throw new Error('Kategori seçilmedi');
    const text = await fsp.readFile(filePath, 'utf8');
    const lines = splitCookieFileContent(text);
    return runCookieBatch({ category, lines, batchSize: Number(batchSize) || 4 });
  });
};

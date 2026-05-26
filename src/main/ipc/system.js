const { shell, dialog, BrowserWindow } = require('electron');
const fs = require('fs');
const { APP_BASE_DIR } = require('../../core/paths');

module.exports = function registerSystemIpc(ipc) {
  ipc.handle('system:openExternal', async (_e, { url }) => {
    await shell.openExternal(url);
    return { ok: true };
  });
  ipc.handle('system:showItemInFolder', async (_e, { path: p }) => {
    shell.showItemInFolder(p);
    return { ok: true };
  });
  ipc.handle('system:getBaseDir', async () => APP_BASE_DIR);

  // Salt-okunur metin dosyası içeriği (UI tarafı için)
  ipc.handle('system:readTextFile', async (_e, { filePath }) => {
    if (!filePath || typeof filePath !== 'string') throw new Error('filePath gerekli');
    if (!fs.existsSync(filePath)) throw new Error(`Dosya bulunamadı: ${filePath}`);
    const stat = fs.statSync(filePath);
    if (stat.size > 5 * 1024 * 1024) throw new Error('Dosya çok büyük (>5 MB)');
    return fs.readFileSync(filePath, 'utf8');
  });

  // Genel metin dosyası seçici (txt / liste girişleri için)
  ipc.handle('system:pickTextFile', async (e, { title } = {}) => {
    const focused = BrowserWindow.fromWebContents(e.sender) || null;
    const opts = {
      title: title || 'Metin dosyası seç',
      properties: ['openFile'],
      filters: [
        { name: 'Metin dosyaları', extensions: ['txt', 'list', 'csv'] },
        { name: 'Tümü', extensions: ['*'] },
      ],
    };
    const r = focused
      ? await dialog.showOpenDialog(focused, opts)
      : await dialog.showOpenDialog(opts);
    if (r.canceled || !r.filePaths || r.filePaths.length === 0) return null;
    return r.filePaths[0];
  });
};

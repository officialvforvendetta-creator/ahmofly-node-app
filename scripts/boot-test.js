// Main process'i Electron olmadan node ile yükle — sadece require zincirini test eder.
process.env.AHMOFLY_BASE_DIR = require('path').resolve(__dirname, '..', '..');

// Electron'u stub'la — main.js electron'dan app, BrowserWindow, ipcMain çağırır.
const stubIpc = { handle: () => {} };
const stubApp = { whenReady: () => Promise.resolve({ then: () => {} }), on: () => {}, quit: () => {} };

require.cache[require.resolve('electron')] = {
  exports: {
    app: { whenReady: () => ({ then: (cb) => { cb && cb(); return { then: () => {} }; } }), on: () => {}, quit: () => {} },
    BrowserWindow: class { constructor() {} loadFile() {} on() {} maximize() {} isDestroyed() { return true; } getBounds() { return {}; } isMaximized() { return false; } static getAllWindows() { return []; } webContents = { send: () => {} } },
    ipcMain: { handle: () => {} },
    dialog: { showOpenDialog: async () => ({ canceled: true, filePaths: [] }) },
    shell: { openExternal: async () => {}, showItemInFolder: () => {} },
  },
};

try {
  require('../src/main/main.js');
  console.log('BOOT OK');
} catch (e) {
  console.error('BOOT FAIL:', e);
  process.exit(1);
}

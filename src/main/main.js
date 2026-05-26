// Electron main process. Pencereyi açar, ayarları yükler/kaydeder,
// tüm IPC handler'larını kaydeder.

const { app, BrowserWindow, ipcMain } = require('electron');
const path = require('path');
const fs = require('fs');

// ⭐ Playwright browser path — geliştirmede proje altı; kurulu uygulamada userData
let PW_BROWSERS_DIR = path.resolve(__dirname, '..', '..', 'pw-browsers');
try { fs.mkdirSync(PW_BROWSERS_DIR, { recursive: true }); } catch (_) {}
process.env.PLAYWRIGHT_BROWSERS_PATH = PW_BROWSERS_DIR;

const { loadGuiSettings, saveGuiSettings } = require('../core/settings');
const logger = require('../core/logger');
const { ensureDir } = require('../core/paths');
const { ensureDefaultCategory, categoryFolder, categoryProblemDir } = require('../core/categoryStore');

const registerCategoryIpc = require('./ipc/categories');
const registerProfileIpc = require('./ipc/profiles');
const registerAccountIpc = require('./ipc/accounts');
const registerBrowserIpc = require('./ipc/browser');
const registerSystemIpc = require('./ipc/system');
const registerOperationsIpc = require('./ipc/operations');
const registerInstagrapiIpc = require('./ipc/instagrapi');
const registerBulkIpc = require('./ipc/bulk');
const registerCookieIpc = require('./ipc/cookie');
const registerStoryReelsIpc = require('./ipc/storyReels');
const registerSchedulerIpc = require('./ipc/scheduler');
const registerMigrateIpc = require('./ipc/migrate');
const registerLogIpc = require('./ipc/logs');
const registerUpdateIpc = require('./ipc/update');
const { initUpdater } = require('./updater');
const schedulerEngine = require('../scheduler/engine');

let mainWindow = null;

async function createMainWindow() {
  const s = await loadGuiSettings();
  mainWindow = new BrowserWindow({
    width: s.width,
    height: s.height,
    x: s.x,
    y: s.y,
    minWidth: 1100,
    minHeight: 680,
    title: 'AhmoFly v6.0 - Profil Yöneticisi (Node)',
    backgroundColor: '#0a0a0f',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  if (s.state === 'maximized') mainWindow.maximize();

  mainWindow.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));

  // Logger → renderer köprüsü
  logger.on('log', (entry) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('log:entry', entry);
    }
  });

  // Pencere kapatılırken konum/boyut kaydet
  let saveTimer = null;
  const scheduleSave = () => {
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(async () => {
      try {
        if (!mainWindow || mainWindow.isDestroyed()) return;
        const bounds = mainWindow.getBounds();
        const state = mainWindow.isMaximized() ? 'maximized' : 'normal';
        await saveGuiSettings({ ...bounds, state });
      } catch (_) {}
    }, 400);
  };
  mainWindow.on('move', scheduleSave);
  mainWindow.on('resize', scheduleSave);
  mainWindow.on('maximize', scheduleSave);
  mainWindow.on('unmaximize', scheduleSave);
  mainWindow.on('close', async () => {
    try {
      const bounds = mainWindow.getBounds();
      const state = mainWindow.isMaximized() ? 'maximized' : 'normal';
      await saveGuiSettings({ ...bounds, state });
    } catch (_) {}
  });
}

function registerIpc() {
  registerCategoryIpc(ipcMain, () => mainWindow);
  registerProfileIpc(ipcMain, () => mainWindow);
  registerAccountIpc(ipcMain, () => mainWindow);
  registerBrowserIpc(ipcMain, () => mainWindow);
  registerSystemIpc(ipcMain, () => mainWindow);
  registerOperationsIpc(ipcMain, () => mainWindow);
  registerInstagrapiIpc(ipcMain, () => mainWindow);
  registerBulkIpc(ipcMain, () => mainWindow);
  registerCookieIpc(ipcMain, () => mainWindow);
  registerStoryReelsIpc(ipcMain, () => mainWindow);
  registerSchedulerIpc(ipcMain, () => mainWindow);
  registerMigrateIpc(ipcMain, () => mainWindow);
  registerLogIpc(ipcMain, () => mainWindow);
  registerUpdateIpc(ipcMain, () => mainWindow);
}

app.whenReady().then(async () => {
  if (app.isPackaged) {
    PW_BROWSERS_DIR = path.join(app.getPath('userData'), 'pw-browsers');
    try { fs.mkdirSync(PW_BROWSERS_DIR, { recursive: true }); } catch (_) {}
    process.env.PLAYWRIGHT_BROWSERS_PATH = PW_BROWSERS_DIR;
    try {
      require('child_process').execSync('node scripts/ensure-pw-browsers.js', {
        cwd: path.join(__dirname, '..', '..'),
        stdio: 'ignore',
      });
    } catch (_) {}
  }
  registerIpc();
  try {
    await ensureDefaultCategory();
  } catch (e) {
    logger.warn('main', `Varsayılan kategori oluşturulamadı: ${e.message}`);
  }
  await createMainWindow();
  initUpdater(() => mainWindow);
  // Eğer disk'te aktif planlama varsa scheduler'ı otomatik başlat (Python ile aynı davranış)
  try {
    const { loadAll } = require('../scheduler/store');
    const all = await loadAll();
    const hasActive = Object.values(all).some(arr => Array.isArray(arr) && arr.some(s => s.active));
    if (hasActive) schedulerEngine.start();
  } catch (e) {
    logger.warn('main', `Scheduler auto-start hata: ${e.message}`);
  }
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createMainWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

process.on('uncaughtException', (err) => {
  console.error('UncaughtException:', err);
  logger.error('main', `UncaughtException: ${err.message}`);
});
process.on('unhandledRejection', (reason) => {
  console.error('UnhandledRejection:', reason);
  logger.error('main', `UnhandledRejection: ${reason}`);
});

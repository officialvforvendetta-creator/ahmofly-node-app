// Otomatik güncelleme — electron-updater (MSI/NSIS paketleri).
// Güncelleme dosyaları bir sunucuda veya GitHub Releases'ta host edilir.

const { app } = require('electron');
const logger = require('../core/logger');

let autoUpdater = null;
let mainWindowGetter = () => null;

function isUpdaterEnabled() {
  return app.isPackaged && process.env.AHMOFLY_DISABLE_UPDATER !== '1';
}

function loadAutoUpdater() {
  if (autoUpdater) return autoUpdater;
  try {
    ({ autoUpdater } = require('electron-updater'));
    autoUpdater.autoDownload = false;
    autoUpdater.autoInstallOnAppQuit = false;
    autoUpdater.allowDowngrade = false;
    return autoUpdater;
  } catch (e) {
    logger.warn('updater', `electron-updater yüklenemedi: ${e.message}`);
    return null;
  }
}

function emit(event, data = {}) {
  const win = mainWindowGetter();
  if (win && !win.isDestroyed()) {
    win.webContents.send('update:status', { event, data });
  }
}

function wireEvents(au) {
  au.on('checking-for-update', () => {
    logger.info('updater', 'Güncelleme kontrol ediliyor...');
    emit('checking');
  });
  au.on('update-available', (info) => {
    logger.info('updater', `Yeni sürüm: ${info.version}`);
    emit('available', {
      version: info.version,
      releaseDate: info.releaseDate,
      releaseNotes: info.releaseNotes,
    });
  });
  au.on('update-not-available', (info) => {
    logger.info('updater', `Güncel sürüm: ${info.version}`);
    emit('not-available', { version: info.version });
  });
  au.on('error', (err) => {
    logger.error('updater', `Hata: ${err.message}`);
    emit('error', { message: err.message });
  });
  au.on('download-progress', (p) => {
    emit('progress', {
      percent: p.percent,
      transferred: p.transferred,
      total: p.total,
      bytesPerSecond: p.bytesPerSecond,
    });
  });
  au.on('update-downloaded', (info) => {
    logger.success('updater', `İndirildi: ${info.version} — kurulum için hazır`);
    emit('downloaded', { version: info.version });
  });
}

function initUpdater(getMainWindow) {
  mainWindowGetter = getMainWindow;
  if (!isUpdaterEnabled()) {
    logger.info('updater', app.isPackaged ? 'Güncelleme devre dışı' : 'Geliştirme modu — güncelleme kapalı');
    return;
  }
  const au = loadAutoUpdater();
  if (!au) return;
  wireEvents(au);
  logger.info('updater', 'Güncelleme modülü hazır');
}

async function checkForUpdates() {
  if (!app.isPackaged) {
    return { ok: false, dev: true, message: 'Geliştirme modunda güncelleme yok (npm start).' };
  }
  if (!isUpdaterEnabled()) {
    return { ok: false, message: 'Güncelleme devre dışı.' };
  }
  const au = loadAutoUpdater();
  if (!au) return { ok: false, message: 'electron-updater yüklü değil.' };
  const result = await au.checkForUpdates();
  const info = result?.updateInfo;
  return {
    ok: true,
    currentVersion: app.getVersion(),
    updateInfo: info ? { version: info.version, releaseDate: info.releaseDate } : null,
  };
}

async function downloadUpdate() {
  const au = loadAutoUpdater();
  if (!au) throw new Error('electron-updater yüklü değil');
  await au.downloadUpdate();
  return { ok: true };
}

function quitAndInstall() {
  const au = loadAutoUpdater();
  if (!au) throw new Error('electron-updater yüklü değil');
  au.quitAndInstall(false, true);
}

function getAppVersion() {
  return app.getVersion();
}

module.exports = {
  initUpdater,
  checkForUpdates,
  downloadUpdate,
  quitAndInstall,
  getAppVersion,
  isUpdaterEnabled,
};

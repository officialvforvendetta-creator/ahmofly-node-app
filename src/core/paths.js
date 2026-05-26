// Uygulama yollarını tek yerden yönetir.
// Veriler (categories.json, Profiller/, Sorunlar_*/, hesaplar.txt) Python sürümüyle
// AYNI klasörde tutulur ki migration sırasında durum bozulmasın.
//
// Python instagram_gui.py: APP_BASE_DIR = script/exe klasörü (AhmoFly kökü).
// Node: AhmoFly/node-app/ geliştirme yapısında veri bir üst klasörde (AhmoFly/).
// SSD'de sadece node-app varsa (D:\node-app) veri node-app içinde tutulur — D:\ köküne yazılmaz.

const path = require('path');
const fs = require('fs');

function isDriveRoot(p) {
  const n = path.normalize(String(p || ''));
  return /^[A-Za-z]:\\?$/.test(n);
}

function hasDataMarkers(dir) {
  try {
    return (
      fs.existsSync(path.join(dir, 'categories.json')) ||
      fs.existsSync(path.join(dir, 'Profiller')) ||
      fs.existsSync(path.join(dir, 'instagram_gui.py')) ||
      fs.existsSync(path.join(dir, 'hesaplar.txt'))
    );
  } catch {
    return false;
  }
}

function isNodeAppRoot(dir) {
  try {
    return (
      fs.existsSync(path.join(dir, 'package.json')) &&
      fs.existsSync(path.join(dir, 'src', 'main', 'main.js'))
    );
  } catch {
    return false;
  }
}

/** node-app veya paketlenmiş exe konumundan proje kökünü bul */
function findNodeAppRoot(startDir) {
  let dir = path.resolve(startDir);
  for (let i = 0; i < 12; i++) {
    if (path.basename(dir) === 'node-app' && isNodeAppRoot(dir)) return dir;
    if (isNodeAppRoot(dir)) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return null;
}

/** Python APP_BASE_DIR karşılığı — mevcut veri dosyalarını yukarı arayarak bul */
function findAhmoFlyDataRoot(startDir) {
  let dir = path.resolve(startDir);

  for (let i = 0; i < 12; i++) {
    if (hasDataMarkers(dir)) return dir;
    const parent = path.dirname(dir);
    if (parent === dir || isDriveRoot(parent)) break;
    dir = parent;
  }

  const nodeApp = findNodeAppRoot(startDir);
  if (nodeApp) {
    const parent = path.dirname(nodeApp);
    // AhmoFly/node-app/ → veri AhmoFly/ kökünde (Python ile aynı)
    if (!isDriveRoot(parent)) return parent;
    // D:\node-app gibi düz yapı → veri node-app içinde
    return nodeApp;
  }

  // Son çare: src/core → node-app
  const fallback = path.resolve(__dirname, '..', '..');
  if (isNodeAppRoot(fallback)) {
    const parent = path.dirname(fallback);
    return isDriveRoot(parent) ? fallback : parent;
  }
  return fallback;
}

function detectBaseDir() {
  if (process.env.AHMOFLY_BASE_DIR) {
    const resolved = path.resolve(process.env.AHMOFLY_BASE_DIR);
    if (isDriveRoot(resolved)) {
      throw new Error(
        `AHMOFLY_BASE_DIR sürücü kökü olamaz (${resolved}). Örn: D:\\AhmoFly veya D:\\node-app`
      );
    }
    return resolved;
  }

  let start = __dirname;
  try {
    const { app } = require('electron');
    if (app?.isPackaged && process.execPath) {
      start = path.dirname(process.execPath);
    }
  } catch (_) {
    // smoke / unit test — electron yok
  }

  const root = findAhmoFlyDataRoot(start);
  if (isDriveRoot(root)) {
    throw new Error(
      `Veri klasörü sürücü köküne çözümlendi (${root}). ` +
      'Projeyi D:\\AhmoFly\\node-app yapısında tutun veya AHMOFLY_BASE_DIR ortam değişkeni ayarlayın.'
    );
  }
  return root;
}

const APP_BASE_DIR = detectBaseDir();

function appPath(...parts) {
  return path.normalize(path.join(APP_BASE_DIR, ...parts));
}

function ensureDir(dir) {
  const normalized = path.normalize(dir);
  if (isDriveRoot(normalized)) {
    throw new Error(
      `Klasör oluşturulamadı: sürücü kökü (${normalized}). ` +
      `Veri yolu: ${APP_BASE_DIR}`
    );
  }
  if (!fs.existsSync(normalized)) {
    fs.mkdirSync(normalized, { recursive: true });
  }
  return normalized;
}

/** Python get_category_folder / get_category_profiles_file ile aynı sanitizasyon */
function safeName(name) {
  let s = '';
  for (const c of String(name || '')) {
    if (/[\p{L}\p{N}]/u.test(c) || c === ' ' || c === '-' || c === '_') s += c;
  }
  return s.trim().replace(/ /g, '_');
}

module.exports = {
  APP_BASE_DIR,
  appPath,
  ensureDir,
  safeName,
  isDriveRoot,
  findAhmoFlyDataRoot,
};

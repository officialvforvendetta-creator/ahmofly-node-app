// Pencere boyut/konum gibi GUI ayarlarının kalıcı saklanması.
// instagram_gui.py: load/save_gui_window_settings, load/save_log_window_settings

const { appPath } = require('./paths');
const { readJson, writeJson } = require('./jsonLock');

const GUI_FILE = appPath('gui_window_settings.json');
const LOG_FILE = (operation) => appPath(`log_window_settings_${operation}.json`);

const DEFAULT_GUI = { width: 1833, height: 879, x: 5, y: 55, state: 'normal' };
const DEFAULT_LOG = { width: 800, height: 600, x: 966, y: 120 };

async function loadGuiSettings() {
  const s = await readJson(GUI_FILE, null);
  return { ...DEFAULT_GUI, ...(s || {}) };
}

async function saveGuiSettings(s) {
  await writeJson(GUI_FILE, s);
}

async function loadLogSettings(operation) {
  const s = await readJson(LOG_FILE(operation), null);
  return { ...DEFAULT_LOG, ...(s || {}) };
}

async function saveLogSettings(operation, s) {
  await writeJson(LOG_FILE(operation), s);
}

module.exports = {
  GUI_FILE,
  loadGuiSettings,
  saveGuiSettings,
  loadLogSettings,
  saveLogSettings,
  DEFAULT_GUI,
  DEFAULT_LOG,
};

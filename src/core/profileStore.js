// Kategori bazlı profil registry'si (profiles_index_<kategori>.json).
// instagram_gui.py: load_profiles, save_profiles, scan_profile_directories,
// save_profile_to_json_threadsafe, update_profile_index muadili.

const fs = require('fs');
const fsp = require('fs').promises;
const path = require('path');
const { readJson, writeJson, updateJson } = require('./jsonLock');
const { categoryFolder, categoryProfilesIndex } = require('./categoryStore');

function nowStamp() {
  const d = new Date();
  const pad = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function profileDirFor(category, username) {
  return path.join(categoryFolder(category), `profile_${cleanUsername(username)}`);
}

function cleanUsername(name) {
  // Python clean_username_for_profile: izin verilen karakterler dışındakileri _ yapar
  return String(name).replace(/[^A-Za-z0-9_.\-]/g, '_');
}

async function loadProfiles(category) {
  return (await readJson(categoryProfilesIndex(category), {})) || {};
}

async function saveProfiles(category, profiles) {
  await writeJson(categoryProfilesIndex(category), profiles);
}

async function upsertProfile(category, username, { profilePath, loginMethod = 'normal', status = 'active' } = {}) {
  return updateJson(categoryProfilesIndex(category), (current) => {
    current = current || {};
    current[username] = {
      profile_path: profilePath || profileDirFor(category, username),
      created_at: current[username]?.created_at || nowStamp(),
      status,
      login_method: loginMethod,
    };
    return current;
  }, {});
}

async function removeProfile(category, username, { deleteFiles = false } = {}) {
  let removedPath = null;
  await updateJson(categoryProfilesIndex(category), (current) => {
    current = current || {};
    if (current[username]) {
      removedPath = current[username].profile_path;
      delete current[username];
    }
    return current;
  }, {});
  if (deleteFiles && removedPath && fs.existsSync(removedPath)) {
    await fsp.rm(removedPath, { recursive: true, force: true }).catch(() => {});
  }
  return removedPath;
}

async function renameProfile(category, oldUsername, newUsername) {
  return updateJson(categoryProfilesIndex(category), (current) => {
    current = current || {};
    if (!current[oldUsername]) return current;
    const old = current[oldUsername];
    const oldPath = old.profile_path;
    const newPath = profileDirFor(category, newUsername);
    if (oldPath !== newPath && fs.existsSync(oldPath)) {
      try { fs.renameSync(oldPath, newPath); } catch (_) {}
    }
    current[newUsername] = { ...old, profile_path: newPath };
    delete current[oldUsername];
    return current;
  }, {});
}

async function scanProfileDirectories(category) {
  // Diskteki profile_<username> klasörlerini tarayıp index'i tamamlar.
  const root = categoryFolder(category);
  if (!fs.existsSync(root)) return {};
  const entries = await fsp.readdir(root, { withFileTypes: true });
  const found = {};
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    if (!entry.name.startsWith('profile_')) continue;
    const username = entry.name.slice('profile_'.length);
    found[username] = path.join(root, entry.name);
  }
  let changed = false;
  await updateJson(categoryProfilesIndex(category), (current) => {
    current = current || {};
    for (const [username, p] of Object.entries(found)) {
      if (!current[username]) {
        current[username] = {
          profile_path: p,
          created_at: nowStamp(),
          status: 'active',
          login_method: 'normal',
        };
        changed = true;
      }
    }
    return current;
  }, {});
  return found;
}

module.exports = {
  loadProfiles,
  saveProfiles,
  upsertProfile,
  removeProfile,
  renameProfile,
  scanProfileDirectories,
  profileDirFor,
  cleanUsername,
};

// Kategori CRUD. instagram_gui.py içindeki load_categories / save_categories /
// add_category / edit_category / delete_category / get_category_folder mantığının karşılığı.

const fs = require('fs').promises;
const fssync = require('fs');
const path = require('path');
const { appPath, ensureDir, safeName } = require('./paths');
const { readJson, writeJson } = require('./jsonLock');

const CATEGORIES_FILE = appPath('categories.json');
const DEFAULT_CATEGORY_NAME = 'Kategori 1';

function nowStamp() {
  const d = new Date();
  const pad = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

/** Python get_category_folder — eski kök chrome_profiles_* klasörünü Profiller/ altına taşır */
function categoryFolder(name) {
  const profillerDir = appPath('Profiller');
  ensureDir(profillerDir);

  const safe = name ? safeName(name) : null;
  const folderName = name ? `chrome_profiles_${safe}` : 'chrome_profiles';
  const newFolder = path.join(profillerDir, folderName);
  const oldFolderAtRoot = appPath(folderName);

  if (fssync.existsSync(oldFolderAtRoot) && !fssync.existsSync(newFolder)) {
    try {
      fssync.renameSync(oldFolderAtRoot, newFolder);
      console.log(`✅ Eski kategori klasörü taşındı: ${oldFolderAtRoot} → ${newFolder}`);
    } catch (e) {
      console.warn(`⚠️ Klasör taşıma hatası (${folderName}): ${e.message}`);
    }
  }
  return newFolder;
}

function categoryProfilesIndex(name) {
  if (!name) return appPath('profiles_index.json');
  return appPath(`profiles_index_${safeName(name)}.json`);
}

function categoryProblemDir(name) {
  return appPath(`Sorunlar_${name}`); // Python: ham kategori adı (örn. "Sorunlar_Kategori 1")
}

function categoryProblemFile(name) {
  return path.join(categoryProblemDir(name), `sorunlu_${name}.txt`);
}

function categoryProblemInstagrapiFile(name) {
  return path.join(categoryProblemDir(name), `sorunluinstagrapi_${name}.txt`);
}

function categoryVideoPositionsFile(name) {
  return appPath(`video_positions_${safeName(name)}.json`);
}

async function loadCategories() {
  return (await readJson(CATEGORIES_FILE, {})) || {};
}

async function saveCategories(categories) {
  await writeJson(CATEGORIES_FILE, categories);
}

/** Python create_default_category — categories.json boşsa varsayılan kategori oluştur */
async function ensureDefaultCategory() {
  const categories = await loadCategories();
  if (Object.keys(categories).length > 0) return categories;

  categories[DEFAULT_CATEGORY_NAME] = {
    created_at: nowStamp(),
    description: 'Varsayılan kategori',
  };
  ensureDir(categoryFolder(DEFAULT_CATEGORY_NAME));
  ensureDir(categoryProblemDir(DEFAULT_CATEGORY_NAME));
  if (!fssync.existsSync(categoryProfilesIndex(DEFAULT_CATEGORY_NAME))) {
    await writeJson(categoryProfilesIndex(DEFAULT_CATEGORY_NAME), {});
  }
  await saveCategories(categories);
  return categories;
}

async function addCategory(name, description = '') {
  const trimmed = String(name || '').trim();
  if (!trimmed) throw new Error('Kategori adı boş olamaz.');
  const categories = await loadCategories();
  if (categories[trimmed]) throw new Error(`Bu kategori adı zaten mevcut: "${trimmed}"`);
  categories[trimmed] = { created_at: nowStamp(), description: description || '' };
  ensureDir(categoryFolder(trimmed));
  ensureDir(categoryProblemDir(trimmed));
  if (!fssync.existsSync(categoryProfilesIndex(trimmed))) {
    await writeJson(categoryProfilesIndex(trimmed), {});
  }
  await saveCategories(categories);
  return categories[trimmed];
}

async function editCategory(oldName, newName, newDescription) {
  const trimmedNew = String(newName || '').trim();
  if (!trimmedNew) throw new Error('Kategori adı boş olamaz.');
  const categories = await loadCategories();
  if (!categories[oldName]) throw new Error(`Kategori bulunamadı: ${oldName}`);
  if (oldName !== trimmedNew && categories[trimmedNew]) {
    throw new Error(`Bu kategori adı zaten mevcut: "${trimmedNew}"`);
  }

  const entry = { ...categories[oldName], description: newDescription || '' };
  if (oldName === trimmedNew) {
    categories[trimmedNew] = entry;
    await saveCategories(categories);
    return;
  }

  const renames = [
    [categoryFolder(oldName), categoryFolder(trimmedNew)],
    [categoryProfilesIndex(oldName), categoryProfilesIndex(trimmedNew)],
    [categoryProblemDir(oldName), categoryProblemDir(trimmedNew)],
    [categoryVideoPositionsFile(oldName), categoryVideoPositionsFile(trimmedNew)],
  ];
  for (const [from, to] of renames) {
    if (fssync.existsSync(from) && !fssync.existsSync(to)) {
      await fs.rename(from, to).catch((e) => {
        console.warn(`Kategori rename uyarı (${from} → ${to}): ${e.message}`);
      });
    }
  }

  delete categories[oldName];
  categories[trimmedNew] = entry;
  await saveCategories(categories);
}

async function deleteCategory(name, { deleteFiles = true } = {}) {
  const categories = await loadCategories();
  if (!categories[name]) return;
  if (Object.keys(categories).length <= 1) {
    throw new Error('En az bir kategori olmalı! Kategori silinemez.');
  }

  if (deleteFiles) {
    await fs.rm(categoryFolder(name), { recursive: true, force: true }).catch(() => {});
    await fs.rm(categoryProfilesIndex(name), { force: true }).catch(() => {});
    await fs.rm(categoryProblemDir(name), { recursive: true, force: true }).catch(() => {});
    await fs.rm(categoryVideoPositionsFile(name), { force: true }).catch(() => {});
  }

  delete categories[name];
  await saveCategories(categories);
}

module.exports = {
  CATEGORIES_FILE,
  DEFAULT_CATEGORY_NAME,
  loadCategories,
  saveCategories,
  ensureDefaultCategory,
  addCategory,
  editCategory,
  deleteCategory,
  categoryFolder,
  categoryProfilesIndex,
  categoryProblemDir,
  categoryProblemFile,
  categoryProblemInstagrapiFile,
  categoryVideoPositionsFile,
};

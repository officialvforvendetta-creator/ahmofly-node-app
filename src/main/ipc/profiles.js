const {
  loadProfiles,
  scanProfileDirectories,
  removeProfile,
} = require('../../core/profileStore');
const { openProfile, closeContext } = require('../../browser/openProfile');
const { bulkOpenProfiles, bulkRemoveProfiles } = require('../../browser/bulkProfileOps');

// Açık olan tarayıcı context'lerini takip etmek için (kullanıcı UI'dan kapatabilsin diye).
const openContexts = new Map(); // key: `${category}|${username}` -> context

module.exports = function registerProfileIpc(ipc) {
  ipc.handle('profiles:list', async (_e, { category }) => {
    if (!category) return {};
    return loadProfiles(category);
  });

  ipc.handle('profiles:scan', async (_e, { category }) => {
    if (!category) return {};
    await scanProfileDirectories(category);
    return loadProfiles(category);
  });

  ipc.handle('profiles:remove', async (_e, { category, username, deleteFiles }) => {
    return removeProfile(category, username, { deleteFiles: Boolean(deleteFiles) });
  });

  ipc.handle('profiles:open', async (_e, { category, username, sessionCheck, autoRelogin }) => {
    const profiles = await loadProfiles(category);
    const entry = profiles[username];
    if (!entry) throw new Error(`Profil index'te yok: ${username}`);
    const key = `${category}|${username}`;
    if (openContexts.has(key)) {
      return { ok: true, alreadyOpen: true };
    }
    const result = await openProfile({
      profilePath: entry.profile_path,
      doSessionCheck: Boolean(sessionCheck),
      autoRelogin: Boolean(autoRelogin),
      operation: 'open-profile',
    });
    openContexts.set(key, result.context);
    result.context.on('close', () => openContexts.delete(key));
    return { ok: true, status: result.status, error: result.error };
  });

  ipc.handle('profiles:openBulk', async (_e, {
    category, usernames, sessionCheck, autoRelogin, batchSize, autoCloseSeconds,
  }) => {
    if (!category) throw new Error('Kategori seçilmedi');
    if (!Array.isArray(usernames) || usernames.length === 0) throw new Error('Profil seçilmedi');
    return bulkOpenProfiles({
      category,
      usernames,
      sessionCheck: Boolean(sessionCheck),
      autoRelogin: Boolean(autoRelogin),
      batchSize: Number(batchSize) || 4,
      openContexts,
      autoCloseSeconds: Number(autoCloseSeconds) || 0,
    });
  });

  ipc.handle('profiles:removeBulk', async (_e, { category, usernames }) => {
    if (!category) throw new Error('Kategori seçilmedi');
    if (!Array.isArray(usernames) || usernames.length === 0) throw new Error('Profil seçilmedi');
    return bulkRemoveProfiles({ category, usernames, openContexts });
  });
};

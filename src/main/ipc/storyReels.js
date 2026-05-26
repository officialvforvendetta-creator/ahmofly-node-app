// Story like + Reels warning IPC'leri.

const { dialog } = require('electron');
const fsp = require('fs').promises;
const { loadProfiles } = require('../../core/profileStore');
const { runStoryLikeBatch } = require('../../browser/storyLike');
const { runReelsWarningBatch } = require('../../browser/reelsWarning');

function selectedProfiles(category, usernames, profilesMap) {
  return usernames
    .map(u => ({ username: u, profile_path: profilesMap[u]?.profile_path }))
    .filter(p => p.profile_path);
}

module.exports = function registerStoryReelsIpc(ipc, getWindow) {
  ipc.handle('story:pickTargetsFile', async () => {
    const win = getWindow();
    const res = await dialog.showOpenDialog(win, {
      title: 'Hedef kullanıcı listesi seç',
      filters: [{ name: 'Metin', extensions: ['txt'] }, { name: 'Tümü', extensions: ['*'] }],
      properties: ['openFile'],
    });
    if (res.canceled || res.filePaths.length === 0) return null;
    return res.filePaths[0];
  });

  ipc.handle('story:loadTargets', async (_e, { filePath }) => {
    const text = await fsp.readFile(filePath, 'utf8');
    return text.split(/\r?\n/).map(l => l.trim().replace(/^@/, '')).filter(Boolean);
  });

  ipc.handle('story:runBatch', async (_e, { category, usernames, targetsFile, batchSize }) => {
    if (!category) throw new Error('Kategori seçilmedi');
    if (!Array.isArray(usernames) || usernames.length === 0) throw new Error('Profil seçilmedi');
    const profilesMap = await loadProfiles(category);
    const profiles = selectedProfiles(category, usernames, profilesMap);
    if (profiles.length === 0) throw new Error('Seçili profillerden hiçbiri index\'te yok');
    const text = await fsp.readFile(targetsFile, 'utf8');
    const targets = text.split(/\r?\n/).map(l => l.trim().replace(/^@/, '')).filter(Boolean);
    if (targets.length === 0) throw new Error('Hedef kullanıcı listesi boş');
    return runStoryLikeBatch({ category, profiles, targets, batchSize: Number(batchSize) || 4 });
  });

  ipc.handle('reels:runWarningCheck', async (_e, { category, usernames, videoPath, batchSize }) => {
    if (!category) throw new Error('Kategori seçilmedi');
    if (!videoPath) throw new Error('Video seçilmedi');
    if (!Array.isArray(usernames) || usernames.length === 0) throw new Error('Profil seçilmedi');
    const profilesMap = await loadProfiles(category);
    const profiles = selectedProfiles(category, usernames, profilesMap);
    if (profiles.length === 0) throw new Error('Seçili profillerden hiçbiri index\'te yok');
    return runReelsWarningBatch({ category, profiles, videoPath, batchSize: Number(batchSize) || 4 });
  });
};

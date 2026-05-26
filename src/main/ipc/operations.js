// Profil üzerinde çalışan toplu işlemler: video upload, profil resmi.
// Python: bulk_upload_video, bulk_change_profile_pic, upload_video_to_selected_profiles muadili.

const { dialog } = require('electron');
const { loadProfiles } = require('../../core/profileStore');
const { loadPositions } = require('../../core/videoPositions');
const { uploadVideoForProfile } = require('../../browser/videoUpload');
const { changeProfilePicture } = require('../../browser/profilePic');
const { runBatched } = require('../../concurrency/pool');
const logger = require('../../core/logger');

module.exports = function registerOperationIpc(ipc, getWindow) {
  ipc.handle('ops:pickVideo', async () => {
    const win = getWindow();
    const res = await dialog.showOpenDialog(win, {
      title: 'Video dosyası seç',
      filters: [
        { name: 'Video', extensions: ['mp4', 'mov', 'webm', 'mkv'] },
        { name: 'Tümü', extensions: ['*'] },
      ],
      properties: ['openFile'],
    });
    if (res.canceled || res.filePaths.length === 0) return null;
    return res.filePaths[0];
  });

  ipc.handle('ops:pickPhoto', async () => {
    const win = getWindow();
    const res = await dialog.showOpenDialog(win, {
      title: 'Fotoğraf seç',
      filters: [
        { name: 'Görsel', extensions: ['jpg', 'jpeg', 'png', 'webp'] },
        { name: 'Tümü', extensions: ['*'] },
      ],
      properties: ['openFile'],
    });
    if (res.canceled || res.filePaths.length === 0) return null;
    return res.filePaths[0];
  });

  ipc.handle('ops:uploadVideoBatch', async (_e, { category, usernames, videoPath, description, batchSize }) => {
    if (!category) throw new Error('Kategori seçilmedi');
    if (!videoPath) throw new Error('Video seçilmedi');
    const profiles = await loadProfiles(category);
    const selected = (usernames || []).map(u => ({ username: u, profile_path: profiles[u]?.profile_path })).filter(p => p.profile_path);
    if (selected.length === 0) throw new Error('Profil seçilmedi');
    const positions = await loadPositions(category);
    const limit = Math.max(1, Math.min(Number(batchSize) || 4, 8));
    logger.info('video_share', `[${category}] ${selected.length} profil için video paylaşımı, paralel: ${limit}`);

    const summary = { total: 0, ok: 0, suspended: 0, fail: 0 };
    const results = await runBatched(selected, limit, async (profile, index) => {
      summary.total++;
      const pos = positions[index % positions.length];
      const position = Array.isArray(pos) ? { x: pos[0], y: pos[1] } : undefined;
      const r = await uploadVideoForProfile({
        category, profile, videoPath, description,
        threadIndex: index % positions.length, position,
      });
      if (r.ok) summary.ok++;
      else if (r.reason === 'suspended') summary.suspended++;
      else summary.fail++;
      return { username: profile.username, ...r };
    });
    return { summary, results };
  });

  ipc.handle('ops:changeProfilePicBatch', async (_e, { category, usernames, photoPath, batchSize }) => {
    if (!category) throw new Error('Kategori seçilmedi');
    if (!photoPath) throw new Error('Foto seçilmedi');
    const profiles = await loadProfiles(category);
    const selected = (usernames || []).map(u => ({ username: u, profile_path: profiles[u]?.profile_path })).filter(p => p.profile_path);
    if (selected.length === 0) throw new Error('Profil seçilmedi');
    const limit = Math.max(1, Math.min(Number(batchSize) || 5, 8));
    logger.info('profile_pic', `[${category}] ${selected.length} profil için profil resmi değişimi, paralel: ${limit}`);
    const summary = { total: 0, ok: 0, fail: 0 };
    const results = await runBatched(selected, limit, async (profile) => {
      summary.total++;
      const r = await changeProfilePicture({ category, profile, photoPath });
      if (r.ok) summary.ok++; else summary.fail++;
      return { username: profile.username, ...r };
    });
    return { summary, results };
  });
};

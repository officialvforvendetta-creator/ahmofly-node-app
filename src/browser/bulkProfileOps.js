// Toplu profil açma / silme — instagram_gui.py open_selected_profiles_bulk + delete_selected_profiles_bulk

const { loadProfiles, removeProfile } = require('../core/profileStore');
const { openProfile, closeContext } = require('./openProfile');
const { runBatched } = require('../concurrency/pool');
const logger = require('../core/logger');

/**
 * @param {object} args
 * @param {string} args.category
 * @param {string[]} args.usernames
 * @param {boolean} [args.sessionCheck]
 * @param {boolean} [args.autoRelogin]
 * @param {number} [args.batchSize]
 * @param {Map} openContexts — main IPC'deki açık context haritası
 */
async function bulkOpenProfiles({
  category,
  usernames,
  sessionCheck = false,
  autoRelogin = false,
  batchSize = 4,
  openContexts,
  autoCloseSeconds = 0,
}) {
  const op = 'bulk-open-profile';
  logger.info(op, `[${category}] Toplu açma: ${usernames.length} profil, session:${sessionCheck}, paralel:${batchSize}`);

  const results = [];
  const openedKeys = [];

  await runBatched(usernames, batchSize, async (username) => {
    try {
      const profiles = await loadProfiles(category);
      const entry = profiles[username];
      if (!entry?.profile_path) {
        results.push({ username, status: 'failed', message: 'Profil bulunamadı' });
        return;
      }

      const key = `${category}|${username}`;
      if (openContexts.has(key)) {
        results.push({ username, status: 'success', message: 'Zaten açık' });
        return;
      }

      const doCheck = Boolean(sessionCheck);
      const doRelogin = doCheck ? true : Boolean(autoRelogin);

      const result = await openProfile({
        profilePath: entry.profile_path,
        doSessionCheck: doCheck,
        autoRelogin: doRelogin,
        operation: op,
      });

      openContexts.set(key, result.context);
      openedKeys.push(key);
      result.context.on('close', () => openContexts.delete(key));

      let message;
      let status;
      if (!doCheck) {
        status = 'success';
        message = 'Profil açıldı';
      } else if (result.status === 'logged_in') {
        status = 'success';
        message = result.relogged ? 'Session güncellendi ✅' : 'Session geçerli ✅';
      } else if (result.status === 'logged_out' || result.status === 'invalid_credentials' || result.status === '2fa_failed') {
        status = 'failed';
        message = 'Otomatik giriş başarısız ❌';
      } else if (result.status === 'suspended') {
        status = 'failed';
        message = 'Hesap askıya alınmış ⛔';
      } else {
        status = result.status === 'unknown' ? 'success' : 'failed';
        message = result.error || `Durum: ${result.status}`;
      }

      results.push({ username, status, message });
      logger.info(op, `[${username}] ${message}`);
    } catch (e) {
      results.push({ username, status: 'failed', message: e.message });
      logger.error(op, `[${username}] ❌ ${e.message}`);
    }
  });

  if (autoCloseSeconds > 0 && openedKeys.length > 0) {
    const sec = autoCloseSeconds;
    logger.info(op, `⏰ ${openedKeys.length} tarayıcı ${sec}s sonra otomatik kapatılacak`);
    setTimeout(async () => {
      let closed = 0;
      for (const key of openedKeys) {
        const ctx = openContexts.get(key);
        if (ctx) {
          try {
            await closeContext(ctx);
            openContexts.delete(key);
            closed++;
          } catch (_) {}
        }
      }
      if (closed > 0) logger.info(op, `✅ ${closed} tarayıcı otomatik kapatıldı`);
    }, sec * 1000);
  }

  const success = results.filter(r => r.status === 'success').length;
  const failed = results.filter(r => r.status === 'failed').length;
  return { results, success, failed, total: results.length };
}

async function bulkRemoveProfiles({ category, usernames, openContexts }) {
  const op = 'bulk-delete-profile';
  logger.info(op, `[${category}] Toplu silme: ${usernames.length} profil`);

  let deleted = 0;
  let failed = 0;

  for (const username of usernames) {
    const key = `${category}|${username}`;
    try {
      if (openContexts?.has(key)) {
        await closeContext(openContexts.get(key)).catch(() => {});
        openContexts.delete(key);
      }
      await removeProfile(category, username, { deleteFiles: true });
      deleted++;
      logger.success(op, `[${username}] ✅ Silindi`);
    } catch (e) {
      failed++;
      logger.error(op, `[${username}] ❌ ${e.message}`);
    }
  }

  return { deleted, failed, total: usernames.length };
}

module.exports = { bulkOpenProfiles, bulkRemoveProfiles };

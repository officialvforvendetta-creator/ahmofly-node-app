// Var olan bir profili (browser context) açar ve isteğe bağlı session kontrolü yapar.
// instagram_gui.py: open_profile_direct / open_profile_with_session_check muadili.

const { launchProfile, closeContext, readAccountMetaFromProfile } = require('./browserFactory');
const { detectStatus } = require('./healthCheck');
const { performLogin } = require('./login');
const logger = require('../core/logger');

async function openProfile({ profilePath, position, doSessionCheck = false, autoRelogin = false, operation = 'open-profile' }) {
  const meta = readAccountMetaFromProfile(profilePath) || {};
  const username = meta.username || '?';
  const log = (m) => logger.info(operation, `[${username}] ${m}`);
  const warn = (m) => logger.warn(operation, `[${username}] ${m}`);

  const context = await launchProfile({ profileDir: profilePath, proxy: meta.proxy, position });
  const page = await context.newPage();
  try {
    await page.goto('https://www.instagram.com/', { waitUntil: 'domcontentloaded', timeout: 45_000 });
  } catch (e) {
    warn(`goto hatası (devam ediliyor): ${e.message.slice(0, 100)}`);
  }
  if (!page.isClosed()) {
    await page.waitForTimeout(2000).catch(() => {});
  }

  if (!doSessionCheck) return { context, page, status: 'unknown' };
  if (page.isClosed()) return { context, page, status: 'unknown' };

  const status = await detectStatus(page).catch(() => 'unknown');
  log(`Oturum durumu: ${status}`);

  if (status === 'logged_in' || !autoRelogin) {
    return { context, page, status };
  }

  if (status === 'logged_out' && meta.username && meta.password) {
    log('Otomatik yeniden giriş deneniyor...');
    const result = await performLogin(context, {
      username: meta.username,
      password: meta.password,
      totpSecret: meta.totp_secret || meta.totpSecret,
    }, { operation });
    const finalStatus = result.status;
    if (finalStatus === 'logged_in') {
      log('✅ Session güncellendi');
      return { context, page: result.page || page, status: 'logged_in', relogged: true };
    }
    return { context, page: result.page || page, status: finalStatus, error: result.error, relogged: false };
  }

  return { context, page, status };
}

module.exports = { openProfile, closeContext };

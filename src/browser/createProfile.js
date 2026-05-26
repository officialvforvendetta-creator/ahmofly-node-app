// Tek hesap için Chrome profili oluştur + login + sonucu kalıcılaştır.
// Python instagram_gui.py: process_single_account + create_profile_with_login_check
// üst seviye akışı (3 retry, her retry'de farklı UA, viewport 480x540).

const fs = require('fs');
const { launchProfile, closeContext, saveAccountMetaToProfile } = require('./browserFactory');
const { performLogin } = require('./login');
const { profileDirFor, upsertProfile, removeProfile } = require('../core/profileStore');
const { writeProblem } = require('../core/problemLog');
const logger = require('../core/logger');

// Python: account-create için kullanılan sabit pozisyonlar (480x540 viewport tiles)
const ACCOUNT_POSITIONS = [
  { x: 0, y: 0 },
  { x: 480, y: 0 },
  { x: 960, y: 0 },
  { x: 1440, y: 0 },
  { x: 0, y: 540 },
  { x: 480, y: 540 },
];

function accountPosition(threadIndex = 0) {
  if (threadIndex == null || !Number.isFinite(threadIndex)) return ACCOUNT_POSITIONS[0];
  return ACCOUNT_POSITIONS[threadIndex % ACCOUNT_POSITIONS.length];
}

// Hangi hatalar için yeniden denenmeli (Python: UI tespit edilemediyse / network'te ERR_ABORTED).
// invalid_credentials, suspended, 2fa_failed, challenge → asla retry, hesabı atla.
const NO_RETRY_STATUSES = new Set([
  'logged_in', 'suspended', '2fa_failed', 'challenge', 'invalid_credentials',
]);

function shouldRetry(status, errMsg) {
  if (NO_RETRY_STATUSES.has(status)) return false;
  if (!errMsg) return true;
  const m = String(errMsg).toLowerCase();
  if (m.includes('yanlış') || m.includes('incorrect') || m.includes('invalid')) return false;
  return true; // ERR_ABORTED, locator timeout, vs. → retry
}

/**
 * @param {object} args
 * @param {string} args.category
 * @param {{username:string,password:string,totpSecret?:string,proxy?:object,raw:string}} args.account
 * @param {{x:number,y:number}} [args.position]
 * @param {number} [args.threadIndex]   position verilmezse ACCOUNT_POSITIONS[threadIndex] kullanılır
 * @param {string} [args.operation='account-create']
 * @param {boolean} [args.keepOpen=false]  true ise context döndürülür, kapatılmaz
 * @param {number} [args.maxRetries=3]  Python: 3 deneme
 */
async function createProfileForAccount({
  category, account, position, threadIndex = 0,
  operation = 'account-create', keepOpen = false, maxRetries = 3,
  reelsCheckVideoPath = null,
}) {
  const op = operation;
  const username = account.username;
  const profileDir = profileDirFor(category, username);
  const log = (m) => logger.info(op, `[${category}] [${username}] ${m}`);
  const warn = (m) => logger.warn(op, `[${category}] [${username}] ${m}`);
  const errLog = (m) => logger.error(op, `[${category}] [${username}] ${m}`);
  const pos = position || accountPosition(threadIndex);

  log(`Profil yaratılıyor: ${profileDir} (pos: ${pos.x},${pos.y})`);

  let lastError = null;
  let lastStatus = 'error';

  for (let attempt = 0; attempt < maxRetries; attempt++) {
    if (attempt > 0) {
      warn(`🔄 ${attempt + 1}. deneme: Farklı user-agent ile yeniden başlatılıyor...`);
      await new Promise(r => setTimeout(r, 2000));
    }

    let context;
    try {
      context = await launchProfile({
        profileDir,
        proxy: account.proxy,
        position: pos,
        uaRetry: attempt,
      });
    } catch (e) {
      lastError = e.message;
      errLog(`(deneme ${attempt + 1}/${maxRetries}) Tarayıcı başlatılamadı: ${e.message}`);
      continue; // tekrar dene
    }

    let result;
    try {
      result = await performLogin(context, account, { operation: op });
    } catch (e) {
      lastError = e.message;
      lastStatus = 'error';
      errLog(`(deneme ${attempt + 1}/${maxRetries}) Beklenmedik login hatası: ${e.message}`);
      await closeContext(context);
      continue;
    }

    if (result.status === 'logged_in') {
      saveAccountMetaToProfile(profileDir, {
        username,
        password: account.password,
        totp_secret: account.totpSecret || '',
        proxy: account.proxy || null,
        created_at: new Date().toISOString(),
      });
      await upsertProfile(category, username, {
        profilePath: profileDir,
        loginMethod: 'normal',
        status: 'active',
      });
      log('✓ Profil index\'e eklendi.');

      // NOT: Profile Edit artık Python `instagrapi` köprüsü üzerinden çalışır
      // (kendi sessionunu username:password:2fa ile yönetir → cookie bridge gereksiz).

      // ⭐ Python: video varsa Reels uyarısı kontrolü (login OK sonrası, Chrome açıkken)
      let reelsResult = null;
      if (reelsCheckVideoPath && fs.existsSync(reelsCheckVideoPath)) {
        try {
          log(`📱 Reels uyarısı kontrolü için video yükleniyor: ${reelsCheckVideoPath}`);
          const page = result.page || (context.pages()[0]) || (await context.newPage());
          // archive/stories sayfası Python'da kullanılıyor, deneyelim
          try {
            await page.goto('https://www.instagram.com/archive/stories/', { waitUntil: 'domcontentloaded', timeout: 30_000 });
            await page.waitForTimeout(3000);
          } catch (_) {}
          const { clickNewPostAndUpload, detectWarning } = require('./reelsWarning');
          await clickNewPostAndUpload(page, reelsCheckVideoPath);
          await page.waitForTimeout(3000);
          const warning = await detectWarning(page, 8000);
          if (warning) {
            warn(`⚠️ Reels uyarısı: ${warning}`);
            // Tamam butonuna bas
            const { clickByText } = require('./login');
            await clickByText(page, ['Tamam', 'OK', 'Got it'], { timeout: 3000 });
            await page.waitForTimeout(1500);
            reelsResult = { warning: true, text: warning };
          } else {
            log('✅ Reels uyarısı çıkmadı');
            reelsResult = { warning: false };
          }
        } catch (e) {
          warn(`Reels kontrolü hatası: ${e.message.slice(0, 100)}`);
          reelsResult = { warning: null, error: e.message };
        }
      }

      if (!keepOpen) {
        // Python: Chrome quit öncesi 3s bekle (son flush için)
        log('⏳ Chrome kapatılmadan önce son flush için 3sn bekleniyor...');
        await new Promise(r => setTimeout(r, 3000));
        await closeContext(context);
        // Python: 5s bekle Chrome tamamen kapansın
        await new Promise(r => setTimeout(r, 1500));
      }
      return {
        ok: true,
        status: 'logged_in',
        profilePath: profileDir,
        reelsCheck: reelsResult,
        context: keepOpen ? context : undefined,
      };
    }

    lastStatus = result.status;
    lastError = result.error || result.status;

    if (result.status === 'suspended') {
      warn('Hesap askıya alınmış — profil siliniyor.');
      await writeProblem(category, account.raw, 'Hesap askıya alınmış');
      await closeContext(context);
      try { await removeProfile(category, username, { deleteFiles: true }); } catch (_) {}
      return { ok: false, status: 'suspended', error: 'Hesap askıya alınmış' };
    }

    if (result.status === 'invalid_credentials' || result.status === '2fa_failed' || result.status === 'challenge') {
      // Python: bu durumlarda atla, profil klasörünü kaydetme/sil
      const reasonMap = {
        invalid_credentials: 'Şifre yanlış',
        '2fa_failed': '2FA başarısız',
        challenge: 'challenge_required',
      };
      const reason = (reasonMap[result.status] || result.status) + (result.error ? `: ${result.error}` : '');
      warn(`✗ ${reason} — hesap atlanıyor`);
      await writeProblem(category, account.raw, reason);
      if (!keepOpen) {
        await closeContext(context);
        // Profil klasörünü sil (Python davranışı)
        await new Promise(r => setTimeout(r, 1500));
        try { await removeProfile(category, username, { deleteFiles: true }); } catch (_) {
          // Klasör hala kilitliyse fs.rmSync ile zorla
          try {
            if (fs.existsSync(profileDir)) fs.rmSync(profileDir, { recursive: true, force: true });
          } catch (_) {}
        }
      }
      return { ok: false, status: result.status, error: reason };
    }

    // Diğer status'lar (error, logged_out, unknown) → retry
    if (!keepOpen) await closeContext(context);
    if (!shouldRetry(result.status, result.error)) break;
  }

  // Tüm denemeler tükendi — Python: profil klasörünü sil
  const reason = `Login başarısız (${maxRetries} deneme): ${lastError || lastStatus}`;
  errLog(`✗ ${reason}`);
  await writeProblem(category, account.raw, reason).catch(() => {});
  if (!keepOpen) {
    try { await removeProfile(category, username, { deleteFiles: true }); } catch (_) {}
  }
  return { ok: false, status: lastStatus || 'error', error: reason };
}

module.exports = { createProfileForAccount, ACCOUNT_POSITIONS, accountPosition };

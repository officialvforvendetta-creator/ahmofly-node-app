// instagram-private-api wrapper — Python `instagrapi` muadili.
// Session disk cache + proxy + 2FA destekli login.
//
// Sıra: 1) Kayıtlı _ig_private_session.json restore
//       2) Playwright profile (kalıcı user-data-dir) cookie'lerini enjekte et
//       3) Password+2FA (son çare — IG bunu çoğu zaman BadPassword ile reddediyor)

const fs = require('fs');
const path = require('path');
const { IgApiClient, IgLoginTwoFactorRequiredError, IgLoginBadPasswordError, IgCheckpointError } = require('instagram-private-api');
const { ensureDir } = require('../core/paths');
const { get2faCode } = require('../core/totp');
const { authenticateIgFromPlaywrightProfile } = require('./cookieBridge');
const logger = require('../core/logger');

function sessionFileFor(profileDir) {
  ensureDir(profileDir);
  return path.join(profileDir, '_ig_private_session.json');
}

async function loadSession(ig, profileDir) {
  const file = sessionFileFor(profileDir);
  if (!fs.existsSync(file)) return false;
  try {
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    await ig.state.deserialize(data);
    return true;
  } catch (_) { return false; }
}

async function saveSession(ig, profileDir) {
  const file = sessionFileFor(profileDir);
  try {
    const serialized = await ig.state.serialize();
    delete serialized.constants;
    fs.writeFileSync(file, JSON.stringify(serialized, null, 2), 'utf8');
  } catch (e) {
    logger.warn('instagrapi', `Session kaydetme hatası: ${e.message}`);
  }
}

function applyProxy(ig, proxy) {
  if (!proxy) return;
  if (typeof proxy === 'string') { ig.state.proxyUrl = proxy; return; }
  const { host, port, username, password, server } = proxy;
  if (server) { ig.state.proxyUrl = server; return; }
  if (host && port) {
    const auth = (username && password) ? `${encodeURIComponent(username)}:${encodeURIComponent(password)}@` : '';
    ig.state.proxyUrl = `http://${auth}${host}:${port}`;
  }
}

/**
 * Login (önce session restore, başarısızsa user/password + 2FA).
 * @param {{username:string, password:string, totpSecret?:string, proxy?:object, profileDir?:string}} args
 * @returns {Promise<{ig:IgApiClient, source:'session'|'password'}>}
 */
async function login({ username, password, totpSecret, proxy, profileDir, allowPasswordLogin = true }) {
  const ig = new IgApiClient();
  ig.state.generateDevice(username);
  applyProxy(ig, proxy);

  // 1) Önce kayıtlı session restore
  if (profileDir) {
    const restored = await loadSession(ig, profileDir);
    if (restored) {
      try {
        await ig.account.currentUser();
        logger.info('instagrapi', `[${username}] Session restore OK (json)`);
        return { ig, source: 'session' };
      } catch (e) {
        logger.info('instagrapi', `[${username}] Session geçersiz: ${e.message?.slice(0, 80)}`);
      }
    }
  }

  // 2) Playwright profile cookie bridge — IG bot detection için kritik
  let cookieBridgeCheckpoint = false;
  if (profileDir && fs.existsSync(profileDir)) {
    try {
      logger.info('instagrapi', `[${username}] Playwright cookie köprüsü deneniyor...`);
      const ig2 = new IgApiClient();
      applyProxy(ig2, proxy);
      const r = await authenticateIgFromPlaywrightProfile(ig2, { username, profileDir, proxy });
      if (r.ok) {
        // current_user bazen "We're sorry, something went wrong" 200 OK döndürür
        // (geçici IG hatası). 2 retry ile dene.
        let me = null;
        let lastErr = null;
        for (let attempt = 0; attempt < 3; attempt++) {
          try {
            me = await ig2.account.currentUser();
            break;
          } catch (e) {
            lastErr = e;
            const msg = e.message || '';
            if (/checkpoint_required|challenge_required/i.test(msg)) break; // retry yararsız
            if (attempt < 2) {
              logger.info('instagrapi', `[${username}] current_user retry ${attempt + 1}/3 (${msg.slice(0, 60)})`);
              await new Promise(r => setTimeout(r, 2500));
            }
          }
        }
        if (me) {
          logger.info('instagrapi', `[${username}] ✓ Cookie köprüsü ile giriş (uid: ${me.pk})`);
          await saveSession(ig2, profileDir);
          return { ig: ig2, source: 'cookie-bridge' };
        }
        const msg = (lastErr?.message || '').slice(0, 160);
        if (/checkpoint_required|challenge_required/i.test(msg)) {
          cookieBridgeCheckpoint = true;
          logger.warn('instagrapi',
            `[${username}] IG checkpoint istiyor (cookie köprüsü cookies aldı ama hesap doğrulama bekliyor). ` +
            `Çözüm: hesabı tarayıcıda manuel açıp güvenlik kontrolünü tamamlayın, sonra Profile Edit'i tekrar deneyin.`
          );
        } else {
          logger.warn('instagrapi', `[${username}] Cookie köprüsü cookies aldı ama API'de geçerli değil (3 deneme): ${msg}`);
        }
      } else {
        logger.info('instagrapi', `[${username}] Cookie köprüsü atlandı: ${r.reason}`);
        // Profilde session cookies yok → hesap hiç başarıyla girememiş demek.
        // Password login bot detection ile reddedilecek → fail-fast.
        if (r.reason === 'no_session_cookies') {
          throw new Error(
            'Bu hesabın Playwright session\'ı yok (profil boş veya çıkış yapmış). ' +
            'Önce "Hesap Oluştur" akışıyla bu hesabı girin, sonra Profile Edit\'i deneyin.'
          );
        }
      }
    } catch (e) {
      // Yukarıdaki throw'ları geçirelim
      if (/Playwright session'ı yok/i.test(e.message || '')) throw e;
      logger.warn('instagrapi', `[${username}] Cookie köprüsü hatası: ${e.message?.slice(0, 100)}`);
    }
  }

  // Cookie köprüsü checkpoint dediyse password login bot detection ile reddedilir → fail-fast
  if (cookieBridgeCheckpoint) {
    throw new Error(
      'IG checkpoint_required: Hesap güvenlik doğrulaması istiyor. ' +
      'Tarayıcıda profili açıp doğrulamayı tamamladıktan sonra tekrar deneyin.'
    );
  }

  // 3) Password + 2FA (son çare — IG genelde BadPassword döner)
  if (!allowPasswordLogin) {
    throw new Error('Cookie köprüsü başarısız ve password login devre dışı');
  }
  if (!password) {
    throw new Error('Password yok');
  }
  try {
    await ig.simulate.preLoginFlow().catch((preErr) => {
      // preLoginFlow içindeki qe/sync de checkpoint_required dönebilir
      const m = preErr.message || '';
      if (/checkpoint_required|challenge_required/i.test(m)) {
        throw new Error(
          'IG checkpoint_required (preLoginFlow): Hesap güvenlik doğrulaması istiyor. ' +
          'Tarayıcıda profili açıp doğrulamayı tamamladıktan sonra tekrar deneyin.'
        );
      }
      // Diğer preLogin hataları sessizce geçilir
    });
    await ig.account.login(username, password);
  } catch (e) {
    if (e instanceof IgLoginTwoFactorRequiredError) {
      if (!totpSecret) throw new Error('2FA gerekli ama totpSecret yok');
      const info = e.response.body.two_factor_info;
      const code = await get2faCode(totpSecret);
      if (!code) throw new Error('TOTP kodu üretilemedi');
      await ig.account.twoFactorLogin({
        username,
        verificationCode: code,
        twoFactorIdentifier: info.two_factor_identifier,
      });
    } else if (e instanceof IgCheckpointError || /checkpoint_required|challenge_required/i.test(e.message || '')) {
      throw new Error(
        'IG checkpoint_required: Hesap güvenlik doğrulaması istiyor. ' +
        'Tarayıcıda profili açıp doğrulamayı tamamladıktan sonra tekrar deneyin.'
      );
    } else if (e instanceof IgLoginBadPasswordError || /bad_password|incorrect/i.test(e.message || '')) {
      throw new Error('Yanlış parola (IG bot detection — Playwright ile hesabı bir kez giriş yaptırın, sonra Profile Edit\'i deneyin)');
    } else {
      throw e;
    }
  }

  await Promise.race([
    ig.simulate.postLoginFlow().catch(() => {}),
    new Promise(r => setTimeout(r, 8000)),
  ]);

  if (profileDir) await saveSession(ig, profileDir);
  return { ig, source: 'password' };
}

module.exports = { login, applyProxy, sessionFileFor, loadSession, saveSession };

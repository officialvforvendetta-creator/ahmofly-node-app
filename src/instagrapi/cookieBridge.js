// instagram-private-api ile Playwright session'ı arasında köprü.
//
// Sorun: instagram-private-api password ile login denerken IG çoğu zaman
// "BadPassword" (gerçekte: bot detection) döndürür. Çözüm: Playwright zaten
// giriş yapmış profilin cookie'lerini alıp ig.state'e enjekte etmek — bu sayede
// password login denenmez, hazır session ile API'ye dalınır.
//
// Bu Python `instagrapi`'nin device fingerprint kalitesi olmadığı için zorunlu.

const { IgApiClient } = require('instagram-private-api');
const { launchProfile, closeContext } = require('../browser/browserFactory');
const { isLoggedIn } = require('../browser/healthCheck');
const logger = require('../core/logger');

// Playwright cookies → instagram-private-api state.cookies (tough-cookie store)
async function injectPlaywrightCookies(ig, playwrightCookies) {
  // ig.state.cookieJar bir tough-cookie CookieJar. setCookie(cookieString, currentUrl)
  // ile cookie ekliyoruz. Her cookie için ayrı setCookie çağrısı.
  const url = 'https://www.instagram.com/';
  for (const c of playwrightCookies) {
    if (!c.name || c.value === undefined) continue;
    // Playwright domain'i .instagram.com olabilir; tough-cookie buna izin verir
    const parts = [`${c.name}=${c.value}`];
    parts.push(`Domain=${c.domain || '.instagram.com'}`);
    parts.push(`Path=${c.path || '/'}`);
    if (c.expires && c.expires > 0) {
      parts.push(`Expires=${new Date(c.expires * 1000).toUTCString()}`);
    }
    if (c.secure) parts.push('Secure');
    if (c.httpOnly) parts.push('HttpOnly');
    if (c.sameSite) parts.push(`SameSite=${c.sameSite}`);
    const cookieStr = parts.join('; ');
    try {
      await ig.state.cookieJar.setCookie(cookieStr, url);
    } catch (e) {
      // tough-cookie strict modu bazı cookie'leri reddedebilir — sessiz geç
    }
  }
}

/**
 * Playwright profilini (kalıcı user-data-dir) açar, IG cookie'lerini alır.
 * Eğer profil login değilse null döner.
 *
 * @param {string} profileDir
 * @param {object} [proxy]
 * @returns {Promise<Array<object>|null>}
 */
async function harvestCookiesFromProfile(profileDir, proxy = null) {
  // headless modda Chromium kalıcı user-data-dir cookie DB'sini bazen okuyamıyor.
  // Bu yüzden VISIBLE açıyoruz (480x540 küçük pencere); 5-6 saniyede kapanır.
  let context;
  try {
    context = await launchProfile({
      profileDir,
      proxy,
      headless: false,
      viewport: { width: 480, height: 540 },
      position: { x: 1200, y: 600 }, // ekranın köşesine
    });
    const page = await context.newPage();
    try {
      await page.goto('https://www.instagram.com/', {
        waitUntil: 'domcontentloaded',
        timeout: 30_000,
      });
    } catch (_) { /* devam */ }
    await page.waitForTimeout(3500);

    const loggedIn = await isLoggedIn(page);
    if (!loggedIn) {
      logger.warn('cookie-bridge', `[${profileDir}] Playwright tarafında logged_in tespit edilemedi (yine de cookies alınıyor)`);
    }

    let cookies = await context.cookies('https://www.instagram.com/');
    // Bazı durumlarda domain filtresi cookie'leri kaçırır — tüm context cookies'i de al
    if (!hasSessionCookies(cookies)) {
      const all = await context.cookies();
      const igOnly = all.filter(c => (c.domain || '').includes('instagram.com'));
      if (igOnly.length > cookies.length) cookies = igOnly;
    }
    return cookies;
  } finally {
    if (context) await closeContext(context).catch(() => {});
  }
}

function hasSessionCookies(cookies) {
  if (!Array.isArray(cookies)) return false;
  return cookies.some(c => c.name === 'sessionid') && cookies.some(c => c.name === 'ds_user_id');
}

/**
 * IgApiClient'ı, mevcut Playwright profile (oturumlu) üzerinden cookie ile authenticate eder.
 * @returns {Promise<{ ok: boolean, reason?: string, ds_user_id?: string }>}
 */
async function authenticateIgFromPlaywrightProfile(ig, { username, profileDir, proxy }) {
  const cookies = await harvestCookiesFromProfile(profileDir, proxy);
  if (!cookies || !hasSessionCookies(cookies)) {
    return { ok: false, reason: 'no_session_cookies' };
  }
  ig.state.generateDevice(username);
  await injectPlaywrightCookies(ig, cookies);
  const dsid = cookies.find(c => c.name === 'ds_user_id');
  if (dsid) {
    // private-api bazı çağrılarda cookieUserId'ye bakar
    try { ig.state.extractCookieValue('ds_user_id'); } catch (_) {}
  }
  return { ok: true, ds_user_id: dsid && dsid.value };
}

/**
 * Login sonrası AÇIK Playwright context'inden cookie'leri alıp
 * instagram-private-api session JSON dosyası yazar.
 * Bu sayede sonraki instagrapi çağrıları password sormaz, direkt session restore ile çalışır.
 *
 * @returns {Promise<{ok:boolean, reason?:string, file?:string}>}
 */
async function exportIgSessionFromLiveContext({ context, username, profileDir, proxy }) {
  if (!context) return { ok: false, reason: 'no_context' };
  const fs = require('fs');
  const path = require('path');
  const { ensureDir } = require('../core/paths');
  const { saveSession } = require('./client');

  let cookies;
  try {
    cookies = await context.cookies('https://www.instagram.com/');
  } catch (e) {
    return { ok: false, reason: 'cookies_read_error', error: e.message };
  }
  if (!hasSessionCookies(cookies)) {
    return { ok: false, reason: 'no_session_cookies' };
  }
  const ig = new IgApiClient();
  ig.state.generateDevice(username);
  if (proxy) {
    if (typeof proxy === 'string') ig.state.proxyUrl = proxy;
    else if (proxy.server) ig.state.proxyUrl = proxy.server;
    else if (proxy.host && proxy.port) {
      const auth = (proxy.username && proxy.password)
        ? `${encodeURIComponent(proxy.username)}:${encodeURIComponent(proxy.password)}@` : '';
      ig.state.proxyUrl = `http://${auth}${proxy.host}:${proxy.port}`;
    }
  }
  await injectPlaywrightCookies(ig, cookies);

  ensureDir(profileDir);
  await saveSession(ig, profileDir);
  return { ok: true, file: path.join(profileDir, '_ig_private_session.json'), cookieCount: cookies.length };
}

module.exports = {
  injectPlaywrightCookies,
  harvestCookiesFromProfile,
  hasSessionCookies,
  authenticateIgFromPlaywrightProfile,
  exportIgSessionFromLiveContext,
};

// Instagram hesap durum kontrolleri.
// instagram_gui.py: check_if_suspended, check_if_logged_out + create_profile_with_login_check
// içindeki başarı kriterleri (URL /consent/, H1 "Giriş bilgilerin kaydedilsin mi?").

const SUSPENDED_MARKERS = [
  'we suspended your account',
  'hesabınızı askıya aldık',
  'your account has been disabled',
  'hesabınız devre dışı',
  'account suspended',
  'hesabınız askıya alındı',
];

const SAVE_INFO_H1_MARKERS = [
  'giriş bilgilerin kaydedilsin mi',
  'save your login info',
];

async function isSuspended(page) {
  try {
    const url = page.url();
    if (/\/accounts\/suspended/i.test(url)) return true;
    const text = (await page.locator('body').innerText({ timeout: 2500 }).catch(() => '')) || '';
    const lowered = text.toLowerCase();
    return SUSPENDED_MARKERS.some(m => lowered.includes(m));
  } catch (_) { return false; }
}

// Python success kriterine göre: URL /onetap/ veya /consent/ ya da
// H1 "Giriş bilgilerin kaydedilsin mi?" → giriş YAPILMIŞ demektir.
async function isAtSaveInfoPrompt(page) {
  try {
    const url = page.url();
    if (/\/accounts\/onetap/i.test(url)) return true;
    const h1 = await page.locator('h1').first().innerText({ timeout: 1500 }).catch(() => '');
    if (h1) {
      const low = h1.toLowerCase();
      if (SAVE_INFO_H1_MARKERS.some(m => low.includes(m))) return true;
    }
    return false;
  } catch (_) { return false; }
}

async function isAtConsent(page) {
  try { return /\/consent\//i.test(page.url()); } catch (_) { return false; }
}

const LOGOUT_PAGE_INDICATORS = [
  'hesabın yok mu?',
  'kaydol',
  'giriş yap',
  'sign up',
  'log in',
  'accounts/emailsignup',
  'accounts/login',
];

async function hasLogoutPageIndicators(page) {
  try {
    const url = (page.url() || '').toLowerCase();
    if (/\/accounts\/login/i.test(url) || /\/accounts\/emailsignup/i.test(url)) return true;
    const html = (await page.content().catch(() => '')).toLowerCase();
    return LOGOUT_PAGE_INDICATORS.some(m => html.includes(m));
  } catch (_) {
    return false;
  }
}

async function isLoggedOut(page) {
  try {
    const url = page.url();
    // Login sayfasındaysa ve onetap değilse logged_out
    if (/\/accounts\/login\//i.test(url) && !/\/onetap/i.test(url)) {
      // Save info prompt URL'de "two_factor" da olabilir; o farklı
      if (/two_factor/i.test(url)) return false;
      // username input görünüyor mu?
      const u = page.locator('input[name="username"], input[name="email"]').first();
      if (await u.isVisible({ timeout: 1200 }).catch(() => false)) return true;
    }
    return false;
  } catch (_) { return false; }
}

async function isLoggedIn(page) {
  try {
    const url = page.url();
    // Login form sayfasında değilse...
    if (/\/accounts\/login\//i.test(url) && !/\/onetap/i.test(url) && !/two_factor/i.test(url)) {
      return false;
    }
    // Save info prompt da loggin başarısı sayılır
    if (await isAtSaveInfoPrompt(page)) return true;
    if (await isAtConsent(page)) return true;
    const selectors = [
      'svg[aria-label="Home"]',
      'svg[aria-label="Anasayfa"]',
      'svg[aria-label="Ana sayfa"]',
      'a[href="/"][role="link"]',
      'nav[role="navigation"]',
      'a[href*="/direct/inbox"]',
    ];
    for (const sel of selectors) {
      if (await page.locator(sel).first().isVisible({ timeout: 800 }).catch(() => false)) {
        return true;
      }
    }
    return false;
  } catch (_) { return false; }
}

async function detectStatus(page) {
  if (await isSuspended(page)) return 'suspended';
  if (await isLoggedIn(page)) return 'logged_in';
  if (await isLoggedOut(page)) return 'logged_out';
  if (await hasLogoutPageIndicators(page)) return 'logged_out';
  return 'unknown';
}

module.exports = {
  isSuspended,
  isLoggedOut,
  isLoggedIn,
  isAtSaveInfoPrompt,
  isAtConsent,
  detectStatus,
  hasLogoutPageIndicators,
  LOGOUT_PAGE_INDICATORS,
  SAVE_INFO_H1_MARKERS,
};

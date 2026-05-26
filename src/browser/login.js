// Instagram login akışı (Playwright) — Python instagram_gui.py birebir uyumu.
// create_profile_with_login_check + open_existing_profile akışı:
//   - force_authentication URL → eski IG arayüzüne zorlar
//   - viewport 480x540 (browserFactory tarafında)
//   - human-like typing, ayrı mesaj logları
//   - cookie banner (EN/TR + Onetrust + role=button fallback)
//   - 2FA prompt (TOTP) + Onayla butonu
//   - SMS/email 2FA URL'i (/two_step_verification) → atla, retry yapma
//   - Save info (onetap) ve consent sayfası → başarı sayılır
//   - postLoginFinalize: ana sayfa flush + session yazımı için bekleme
//   - invalid_credentials ve 2fa_failed durumlarını net döndürür

const { get2faCode } = require('../core/totp');
const logger = require('../core/logger');
const {
  detectStatus, isSuspended, isLoggedIn,
  isAtSaveInfoPrompt, isAtConsent,
} = require('./healthCheck');

// Python: force_authentication parametreli URL → eski login UI'a zorlar
const LOGIN_URL = 'https://www.instagram.com/accounts/login/?force_authentication&platform_app_id=17951132926087090';

const COOKIE_BUTTON_TEXTS = [
  // EN
  'Allow all cookies', 'Allow All', 'Accept All',
  'Allow essential and optional cookies', 'Allow essential cookies',
  'Only allow essential cookies', 'Accept', 'Accept all',
  // TR
  'Tümüne izin ver', 'Tüm çerezlere izin ver', 'Hepsini kabul et',
  'Yalnızca gerekli', 'Yalnızca gerekli çerezlere izin ver',
  'Yalnızca temel çerezlere izin ver', 'Kabul Et', 'Kabul et',
];

const NOT_NOW_TEXTS = [
  'Not Now', 'Not now', 'Şimdi Değil', 'Şimdi değil',
  'Daha Sonra', 'Daha sonra', 'Later', 'Skip',
];

const CONFIRM_TEXTS_2FA = [
  'Confirm', 'Onayla', 'Continue', 'Devam Et', 'Devam et',
  'Next', 'İleri', 'Submit', 'Gönder',
];

const SAVE_INFO_NOT_NOW_LABELS = [
  'Not Now', 'Şimdi Değil', 'Şimdi değil', 'Not now', 'Daha Sonra', 'Later',
];

const MSG_DISMISS_LABELS = [
  // "Mesajlar sekmesinde yeni görünüm" uyarısı
  'Tamam', 'OK', 'Got it', 'Got It', 'Anladım', 'Dismiss', 'Kapat',
];

async function dismissCookieBanner(page, { rounds = 2 } = {}) {
  for (let r = 0; r < rounds; r++) {
    let clicked = false;
    for (const text of COOKIE_BUTTON_TEXTS) {
      const loc = page.locator(`button:has-text("${text}")`).first();
      if (await loc.isVisible({ timeout: 500 }).catch(() => false)) {
        try { await loc.click({ timeout: 1500 }); clicked = true; break; } catch (_) {}
      }
    }
    if (!clicked) {
      const found = await page.evaluate((texts) => {
        const btns = Array.from(document.querySelectorAll('button, div[role="button"], [tabindex="0"]'));
        for (const b of btns) {
          const t = (b.textContent || '').trim();
          if (texts.some(x => t === x || t.toLowerCase() === x.toLowerCase())) {
            try { b.click(); return t; } catch (_) {}
          }
        }
        return null;
      }, COOKIE_BUTTON_TEXTS).catch(() => null);
      clicked = !!found;
    }
    if (clicked) { await page.waitForTimeout(700); }
    else break;
  }
}

// Bir buton/role=button içinden text'e göre tıklar.
// Tam eşleşme önce, sonra includes (negatif kelimeler hariç).
async function clickByText(page, texts, { timeout = 4000, excludeWords = [] } = {}) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    // 1) exact match button
    for (const t of texts) {
      const loc = page.locator(`button:has-text("${t}"), div[role="button"]:has-text("${t}")`).first();
      if (await loc.isVisible({ timeout: 300 }).catch(() => false)) {
        try { await loc.click({ timeout: 1500 }); return t; } catch (_) {}
      }
    }
    // 2) DOM tarayıcı fallback
    const hit = await page.evaluate(({ texts, excludeWords }) => {
      const btns = Array.from(document.querySelectorAll('button, div[role="button"], [tabindex="0"]'));
      for (const b of btns) {
        const raw = (b.textContent || '').trim();
        const t = raw.toLowerCase();
        const exact = texts.some(x => raw === x || t === x.toLowerCase());
        const includes = !exact && texts.some(x => t.includes(x.toLowerCase()));
        if (!exact && !includes) continue;
        if (excludeWords.some(w => t.includes(w.toLowerCase()))) continue;
        try { b.click(); return raw; } catch (_) {}
      }
      return null;
    }, { texts, excludeWords }).catch(() => null);
    if (hit) return hit;
    await page.waitForTimeout(300);
  }
  return null;
}

async function dismissPostLoginPrompts(page) {
  for (let i = 0; i < 3; i++) {
    const clicked = await clickByText(page, NOT_NOW_TEXTS, { timeout: 1200 });
    if (!clicked) break;
    await page.waitForTimeout(700);
  }
}

async function typeHuman(locator, text, { perChar = [40, 90] } = {}) {
  try { await locator.click({ timeout: 5000 }); } catch (_) {}
  try { await locator.fill(''); } catch (_) {}
  // Karakter karakter yaz, küçük rastgele gecikme (insan davranışı)
  for (const ch of String(text)) {
    const d = Math.floor(perChar[0] + Math.random() * (perChar[1] - perChar[0]));
    await locator.type(ch, { delay: d });
  }
  // Doğrulama
  const val = await locator.inputValue().catch(() => '');
  if (val !== text) {
    try { await locator.fill(''); } catch (_) {}
    await locator.type(text, { delay: 80 });
  }
}

async function findUsernameInput(page, timeout = 25_000) {
  const start = Date.now();
  const selectors = [
    'input[name="username"]',
    'input[name="email"]',
    'input[autocomplete="username"]',
    'input[aria-label*="kullan" i]',
    'input[aria-label*="phone" i]',
    'input[aria-label*="e-posta" i]',
    'input[aria-label*="email" i]',
  ];
  while (Date.now() - start < timeout) {
    for (const sel of selectors) {
      const loc = page.locator(sel).first();
      if (await loc.isVisible({ timeout: 400 }).catch(() => false)) return loc;
    }
    await page.waitForTimeout(400);
  }
  throw new Error('Login arayüzü tespit edilemedi (username/email inputu yok)');
}

async function findPasswordInput(page, timeout = 10_000) {
  const start = Date.now();
  const selectors = [
    'input[name="password"]',
    'input[name="pass"]',
    'input[autocomplete="current-password"]',
    'input[type="password"]',
  ];
  while (Date.now() - start < timeout) {
    for (const sel of selectors) {
      const loc = page.locator(sel).first();
      if (await loc.isVisible({ timeout: 400 }).catch(() => false)) return loc;
    }
    await page.waitForTimeout(300);
  }
  throw new Error('Password inputu bulunamadı');
}

async function findTwoFaInput(page, timeout = 3000) {
  const start = Date.now();
  const selectors = [
    'input[name="verificationCode"]',
    'input[aria-label*="güvenlik kodu" i]',
    'input[aria-label*="kod" i]',
    'input[aria-label*="code" i]',
    'input[autocomplete="one-time-code"]',
    'input[inputmode="numeric"][maxlength="6"]',
    'input[type="tel"][maxlength="6"]',
  ];
  while (Date.now() - start < timeout) {
    for (const sel of selectors) {
      const loc = page.locator(sel).first();
      if (await loc.isVisible({ timeout: 250 }).catch(() => false)) return loc;
    }
    await page.waitForTimeout(250);
  }
  return null;
}

// Login başarısından sonra:
// 1) Save info ekranındaysa "Şimdi değil" → 8s
// 2) Mesajlar yeni görünüm uyarısı varsa kapat
// 3) Ana sayfaya git → 8s session flush
// 4) Ek 10s bekle (Python create_profile_with_login_check sonu)
async function postLoginFinalize(page, op, username) {
  const log = (m) => logger.info(op, `[${username}] ${m}`);
  try {
    if (await isAtSaveInfoPrompt(page)) {
      const clicked = await clickByText(page, SAVE_INFO_NOT_NOW_LABELS, { timeout: 6000 });
      if (clicked) {
        log('"Şimdi değil" butonuna basıldı, session kaydı için 8sn bekleniyor...');
        await page.waitForTimeout(8000);
      }
    }
  } catch (_) {}

  // Mesajlar sekmesi yeni görünüm uyarısını kapat (varsa)
  try { await clickByText(page, MSG_DISMISS_LABELS, { timeout: 1200 }); } catch (_) {}

  // Ana sayfaya git → session flush
  try {
    log('📱 Ana sayfaya gidiliyor (session flush)...');
    await page.goto('https://www.instagram.com/', { waitUntil: 'domcontentloaded', timeout: 30_000 });
  } catch (_) {}
  await page.waitForTimeout(2000);
  // Yine "Mesajlar yeni görünüm" uyarısı çıkabilir
  try { await clickByText(page, MSG_DISMISS_LABELS, { timeout: 1500 }); } catch (_) {}
  try { await dismissPostLoginPrompts(page); } catch (_) {}

  log('⏳ Session kaydediliyor, 10sn bekleniyor...');
  await page.waitForTimeout(10_000);
}

/**
 * @param {import('playwright').BrowserContext} context
 * @param {{username:string,password:string,totpSecret?:string}} account
 * @param {{operation?:string}} [opts]
 */
async function performLogin(context, account, opts = {}) {
  const op = opts.operation || 'login';
  const log = (m) => logger.info(op, `[${account.username}] ${m}`);
  const warn = (m) => logger.warn(op, `[${account.username}] ${m}`);
  const err = (m) => logger.error(op, `[${account.username}] ${m}`);

  const page = await context.newPage();
  try {
    log('Login sayfası açılıyor...');
    try {
      await page.goto(LOGIN_URL, { waitUntil: 'load', timeout: 45_000 });
    } catch (e) {
      warn(`Sayfa load timeout, devam: ${e.message.slice(0, 80)}`);
    }
    await page.waitForTimeout(2500);

    await dismissCookieBanner(page);

    // Çok hızlı şekilde "zaten girişli" durumunu yakala
    if (await isLoggedIn(page)) {
      log('Zaten girişli — postLoginFinalize çalıştırılıyor.');
      await postLoginFinalize(page, op, account.username);
      return { status: 'logged_in', page };
    }

    log('Login arayüzü aranıyor...');
    let usernameInput;
    try {
      usernameInput = await findUsernameInput(page, 25_000);
    } catch (_) {
      await dismissCookieBanner(page);
      await page.waitForTimeout(1500);
      usernameInput = await findUsernameInput(page, 10_000);
    }

    log('Kullanıcı adı giriliyor...');
    await typeHuman(usernameInput, account.username);
    await page.waitForTimeout(800);

    const passwordInput = await findPasswordInput(page);
    log('Parola giriliyor...');
    await typeHuman(passwordInput, account.password);
    await page.waitForTimeout(1200);

    log('Giriş gönderiliyor (Enter)...');
    await passwordInput.press('Enter').catch(async () => {
      const submitBtn = page.locator('button[type="submit"]').first();
      if (await submitBtn.isVisible({ timeout: 1500 }).catch(() => false)) {
        await submitBtn.click({ timeout: 5000 }).catch(() => {});
      }
    });

    // Python: 5s bekle
    await page.waitForTimeout(5000);

    // Hata uyarısı (yanlış parola)
    const errorAlert = page.locator('p[id="slfErrorAlert"], div[role="alert"], div[id*="error"]');
    if (await errorAlert.first().isVisible({ timeout: 1200 }).catch(() => false)) {
      const text = (await errorAlert.first().innerText().catch(() => '')) || '';
      if (/incorrect|hatalı|yanlış|wrong|invalid|geçerli değil/i.test(text)) {
        err(`Yanlış parola/kullanıcı adı: ${text.slice(0, 120)}`);
        return { status: 'invalid_credentials', error: `Yanlış parola/kullanıcı adı: ${text}`, page };
      }
    }

    if (await isSuspended(page)) {
      warn('Hesap askıya alınmış.');
      return { status: 'suspended', page };
    }

    if (/\/challenge\//i.test(page.url())) {
      warn('Challenge ekranı geldi.');
      return { status: 'challenge', error: 'challenge_required', page };
    }

    // 2FA prompt? (TOTP input)
    const twofaInput = await findTwoFaInput(page, 3500);
    if (twofaInput) {
      log('2FA istendi.');
      if (!account.totpSecret) {
        warn('2FA istendi ama secret yok — atlanıyor.');
        return { status: '2fa_failed', error: '2FA secret yok', page };
      }
      const code = await get2faCode(account.totpSecret);
      if (!code) {
        warn('2FA kodu üretilemedi.');
        return { status: '2fa_failed', error: 'TOTP kodu üretilemedi', page };
      }
      log(`2FA kodu giriliyor: ${code}`);
      await typeHuman(twofaInput, code, { perChar: [50, 100] });
      await page.waitForTimeout(1300);

      const confirmed = await clickByText(page, CONFIRM_TEXTS_2FA, { timeout: 8000 });
      if (!confirmed) {
        log('2FA Onay butonu bulunamadı, Enter ile gönderiliyor...');
        await twofaInput.press('Enter').catch(() => {});
      } else {
        log(`2FA onay butonuna basıldı: "${confirmed}"`);
      }
      log('2FA onaylandı, Instagram\'ın hesaba girmesi için 10sn bekleniyor...');
      await page.waitForTimeout(10_000);

      if (await isSuspended(page)) return { status: 'suspended', page };
      if (/\/challenge\//i.test(page.url())) return { status: 'challenge', error: 'challenge_required', page };

      // Hala two_factor/two_step_verification URL'sindeyse 2FA başarısız
      if (/two_factor|two_step_verification/i.test(page.url())) {
        warn('2FA kabul edilmedi (hala 2FA URL\'sinde) — kod yanlış olabilir.');
        return { status: '2fa_failed', error: '2FA kodu kabul edilmedi (TOTP secret yanlış olabilir)', page };
      }
    } else {
      // 2FA input görünmedi — URL bizi SMS/email/cihaz 2FA sayfasına atmış olabilir.
      // Bu durumda TOTP'umuz işe yaramaz, atla.
      if (/two_step_verification|two_factor/i.test(page.url())) {
        warn('Hesap SMS/email/cihaz 2FA istiyor (uygulamada TOTP secret eşleşmedi) — atlanıyor.');
        return {
          status: '2fa_failed',
          error: 'IG SMS/email 2FA istedi (TOTP secret yanlış veya tanımlı değil)',
          page,
        };
      }
      // 2FA istenmedi VE URL hala login ekranındaysa → şifre yanlış
      if (/\/accounts\/login\//i.test(page.url()) && !/\/onetap/i.test(page.url())) {
        const stillUsername = page.locator('input[name="username"], input[name="email"]').first();
        if (await stillUsername.isVisible({ timeout: 1500 }).catch(() => false)) {
          err('Şifre yanlış görünüyor (form tekrar yüklendi, 2FA istenmedi).');
          return { status: 'invalid_credentials', error: 'Şifre yanlış (form tekrar yüklendi)', page };
        }
      }
    }

    // ⭐ BAŞARI KRİTERLERİ (Python instagram_gui.py) ⭐
    await page.waitForTimeout(3000);

    // 1) /consent/ → reklam onay sayfası, başarı
    if (await isAtConsent(page)) {
      log('✓ Giriş başarılı! (consent sayfası tespit edildi)');
      await page.waitForTimeout(5000);
      await postLoginFinalize(page, op, account.username);
      return { status: 'logged_in', page };
    }

    // 2) "Giriş bilgilerin kaydedilsin mi?" / "Save your login info?"
    if (await isAtSaveInfoPrompt(page)) {
      log('✓ Giriş başarılı! ("Giriş bilgilerin kaydedilsin mi?" ekranı görüldü)');
      await postLoginFinalize(page, op, account.username);
      return { status: 'logged_in', page };
    }

    // 3) Genel logged_in tespiti
    await dismissPostLoginPrompts(page);
    await page.waitForTimeout(1500);
    if (await isLoggedIn(page)) {
      log('✓ Giriş başarılı.');
      await postLoginFinalize(page, op, account.username);
      return { status: 'logged_in', page };
    }

    // SMS/email 2FA URL — confirm sonrası tekrar kontrol (kullanıcı kodu yanlış girmiş olabilir)
    if (/two_step_verification|two_factor/i.test(page.url())) {
      warn('2FA URL\'sinde takılı kaldı — kod yanlış kabul edildi.');
      return { status: '2fa_failed', error: 'IG SMS/email/TOTP doğrulaması başarısız', page };
    }

    const status = await detectStatus(page);
    if (status === 'logged_in') {
      log('✓ Giriş başarılı.');
      await postLoginFinalize(page, op, account.username);
      return { status: 'logged_in', page };
    }

    warn(`Giriş tamamlanamadı (url: ${page.url()})`);
    return { status: status === 'unknown' ? 'logged_out' : status, error: `Son durum: ${status}`, page };
  } catch (e) {
    err(`Login hatası: ${e.message}`);
    return { status: 'error', error: e.message, page };
  }
}

module.exports = {
  performLogin,
  postLoginFinalize,
  dismissCookieBanner,
  dismissPostLoginPrompts,
  clickByText,
  findUsernameInput,
  findPasswordInput,
  findTwoFaInput,
  LOGIN_URL,
  COOKIE_BUTTON_TEXTS,
  NOT_NOW_TEXTS,
  CONFIRM_TEXTS_2FA,
  MSG_DISMISS_LABELS,
};

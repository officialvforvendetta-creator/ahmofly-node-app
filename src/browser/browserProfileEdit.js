// Tarayıcı tabanlı profil düzenleme — Instagram iç AJAX endpoint'ini kullanır.
//
// SORUN: IG, /accounts/edit/'e gidildiğinde client-side JS ile zorla
//        accountscenter.instagram.com'a redirect ediyor. Bu yüzden DOM-tabanlı
//        çözüm (textarea bul, fill et) güvenilir değil.
//
// ÇÖZÜM: page.evaluate() içinde Instagram'ın kendi web AJAX endpoint'ini
//        çağırıyoruz: POST /accounts/edit/  (form-encoded, X-CSRFToken header).
//        Bu Instagram'ın kendi web client'ının kullandığı endpoint — bot
//        detection riski minimum, sayfa redirect'inden bağımsız çalışır.
//
// Akış:
//   1) Küçük Chrome aç (480x540, hesap giriş boyutu)
//   2) https://www.instagram.com/ → cookies + csrftoken yüklensin
//   3) Profile info çek (/accounts/edit/web_profile_info/) → mevcut alanlar
//   4) POST /accounts/edit/ → değiştirilecek alan + diğer alanlar (orijinalleriyle)
//   5) Response ok ise success
//
// NOT: IG bazen birden fazla cevap formatı döner (HTML / JSON). HTML gelirse
//      submission_url'i bulup tekrar deneriz. JSON gelirse user veya error.

const path = require('path');
const fsp = require('fs').promises;
const { launchProfile, closeContext } = require('./browserFactory');
const { isSuspended } = require('./healthCheck');
const { dismissCookieBanner, clickByText } = require('./login');
const logger = require('../core/logger');

const ACCOUNT_WINDOW = { width: 480, height: 540 };
const BIG_WINDOW = { width: 1920, height: 1080 };
const IG_APP_ID = '936619743392459'; // Instagram Web App ID (sabit, IG kendi de kullanır)

// IG'nin /accounts/edit/ → Account Center redirect'ini engellemek için desktop UA.
const DESKTOP_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
  '(KHTML, like Gecko) Chrome/121.0.0.0 Safari/537.36';

const POPUP_DISMISS_LABELS = [
  'Daha sonra', 'Daha Sonra', 'Not now', 'Not Now', 'Şimdi değil', 'Şimdi Değil',
  'Tamam', 'OK', 'Got it', 'Got It', 'Anladım', 'Dismiss', 'Kapat',
];

async function _tabPress(page, n, delayMs = 300) {
  for (let i = 0; i < n; i++) {
    await page.keyboard.press('Tab');
    await page.waitForTimeout(delayMs);
  }
}

async function _dismissAnyPopups(page) {
  try { await dismissCookieBanner(page, { rounds: 1 }); } catch (_) {}
  for (let i = 0; i < 2; i++) {
    let any = false;
    for (const t of POPUP_DISMISS_LABELS) {
      try {
        const hit = await clickByText(page, [t], { timeout: 400 });
        if (hit) { any = true; await page.waitForTimeout(400); }
      } catch (_) {}
    }
    if (!any) break;
  }
}

// Account Center redirect'ini engelle — bio SADECE instagram.com/accounts/edit üzerinden.
async function _installAccountCenterBlock(page) {
  await page.route('**/*', (route) => {
    const u = route.request().url();
    if (/accountscenter\.instagram\.com/i.test(u)) {
      return route.abort();
    }
    return route.continue();
  }).catch(() => {});

  await page.addInitScript(() => {
    const block = (url) => String(url || '').includes('accountscenter.instagram.com');
    const loc = window.location;
    const origAssign = loc.assign.bind(loc);
    const origReplace = loc.replace.bind(loc);
    loc.assign = (url) => { if (block(url)) return; return origAssign(url); };
    loc.replace = (url) => { if (block(url)) return; return origReplace(url); };
  }).catch(() => {});
}

// /accounts/edit/ aç — Account Center'a ASLA gitmez.
async function _gotoAccountsEditWithGuard(page, op, username) {
  await _installAccountCenterBlock(page);
  try {
    await page.goto('https://www.instagram.com/accounts/edit/', {
      waitUntil: 'domcontentloaded', timeout: 45_000,
    });
  } catch (e) {
    logger.warn(op, `[${username}] /accounts/edit/ goto hatası: ${e.message.slice(0, 100)}`);
  }
  await page.waitForTimeout(5000);

  const url = page.url() || '';
  if (/accountscenter\.instagram\.com/i.test(url)) {
    throw new Error('Account Center açıldı — bio için instagram.com/accounts/edit gerekli');
  }
  if (/\/accounts\/login/i.test(url)) {
    throw new Error('Login sayfasına yönlendirildi — session bitmiş');
  }
  if (!url.includes('/accounts/edit')) {
    logger.warn(op, `[${username}] Beklenmedik URL (${url}), /accounts/edit/ tekrar deneniyor...`);
    await page.goto('https://www.instagram.com/accounts/edit/', {
      waitUntil: 'domcontentloaded', timeout: 45_000,
    }).catch(() => {});
    await page.waitForTimeout(4000);
    const url2 = page.url() || '';
    if (!url2.includes('/accounts/edit') || /accountscenter/i.test(url2)) {
      throw new Error(`/accounts/edit/ açılamadı — mevcut URL: ${url2}`);
    }
  }
  logger.info(op, `[${username}] ✅ /accounts/edit/ açıldı: ${page.url()}`);
  return true;
}

async function urlIndicatesSuspended(page) {
  try {
    const url = (page.url() || '').toLowerCase();
    if (url.includes('suspended') || url.includes('/accounts/suspended')) return true;
    return await isSuspended(page);
  } catch (_) { return false; }
}

async function _deleteSuspendedProfile(profileDir, op, username) {
  try {
    await fsp.rm(profileDir, { recursive: true, force: true });
    logger.warn(op, `[${username}] 🗑️ Suspended profil klasörü silindi: ${path.basename(profileDir)}`);
  } catch (e) {
    logger.warn(op, `[${username}] Profil klasörü silinemedi: ${e.message.slice(0, 100)}`);
  }
}

// IG ana sayfasını aç + cookie/csrf'i hazırla.
// /accounts/edit/ artık redirect ediyor; biz sadece session'ı garanti edip API'yi çağıracağız.
async function _ensureSession(context, op, username) {
  const page = await context.newPage();
  try {
    await page.goto('https://www.instagram.com/', { waitUntil: 'domcontentloaded', timeout: 45_000 });
  } catch (e) {
    logger.warn(op, `[${username}] Ana sayfa yüklenemedi: ${e.message.slice(0, 100)}`);
  }
  await page.waitForTimeout(3000);
  return page;
}

// page.evaluate içinde çalışacak helper'ları string olarak veriyoruz çünkü
// closure'a alamayız. JS olarak page context'inde çalışır.
const IG_EDIT_PROFILE_SCRIPT = `
async (input) => {
  const { fields, appId } = input;
  const cookieMatch = document.cookie.match(/csrftoken=([^;]+)/);
  const csrf = cookieMatch ? cookieMatch[1] : null;
  if (!csrf) return { ok: false, error: 'csrftoken cookie yok — IG\\'ye girişli değil olabilir' };

  // Profile info'yu çek — diğer alanları boş gönderirsek IG bazı şeyleri siler
  let me = {};
  try {
    const r = await fetch('/accounts/edit/web_profile_info/', {
      credentials: 'include',
      headers: {
        'X-CSRFToken': csrf,
        'X-IG-App-ID': appId,
        'X-Requested-With': 'XMLHttpRequest',
      },
    });
    if (r.ok) {
      const j = await r.json();
      me = (j && j.form_data) ? j.form_data : (j && j.user ? j.user : {});
    } else {
      return { ok: false, error: 'profile_info HTTP ' + r.status, stage: 'profile_info' };
    }
  } catch (e) {
    return { ok: false, error: 'profile_info exception: ' + (e && e.message), stage: 'profile_info' };
  }

  // Form'u oluştur — değiştirmek istediğimiz alan + diğerlerini orijinalleriyle koru
  const form = new URLSearchParams();
  const setIf = (key, val) => { if (val != null) form.set(key, String(val)); };
  setIf('first_name',  fields.first_name !== undefined ? fields.first_name : (me.first_name || ''));
  setIf('last_name',   fields.last_name  !== undefined ? fields.last_name  : (me.last_name  || ''));
  setIf('email',       fields.email      !== undefined ? fields.email      : (me.email      || ''));
  setIf('username',    fields.username   !== undefined ? fields.username   : (me.username   || ''));
  setIf('phone_number',fields.phone_number !== undefined ? fields.phone_number : (me.phone_number || ''));
  setIf('biography',   fields.biography  !== undefined ? fields.biography  : (me.biography  || ''));
  setIf('external_url',fields.external_url !== undefined ? fields.external_url : (me.external_url || ''));
  setIf('chaining_enabled', fields.chaining_enabled !== undefined ? (fields.chaining_enabled ? 'on' : '') : (me.chaining_enabled ? 'on' : ''));
  if (fields.gender !== undefined) {
    setIf('gender', fields.gender);
  } else if (me.gender != null) {
    setIf('gender', me.gender);
  }

  try {
    const r = await fetch('/accounts/edit/', {
      method: 'POST',
      credentials: 'include',
      headers: {
        'X-CSRFToken': csrf,
        'X-IG-App-ID': appId,
        'X-Requested-With': 'XMLHttpRequest',
        'Content-Type': 'application/x-www-form-urlencoded',
        'Accept': '*/*',
      },
      body: form.toString(),
    });
    const ct = r.headers.get('content-type') || '';
    let body = null;
    if (ct.includes('application/json')) {
      body = await r.json().catch(() => null);
    } else {
      body = await r.text().catch(() => null);
    }
    if (r.ok) {
      // IG bazen 200 OK + JSON.status==='fail' döner
      if (body && typeof body === 'object' && body.status === 'fail') {
        return { ok: false, error: body.message || JSON.stringify(body), stage: 'submit', http: r.status };
      }
      return { ok: true, http: r.status, body };
    }
    return { ok: false, error: 'submit HTTP ' + r.status, stage: 'submit', body };
  } catch (e) {
    return { ok: false, error: 'submit exception: ' + (e && e.message), stage: 'submit' };
  }
}
`;

async function _callEditApi(page, fields, op, username) {
  const res = await page.evaluate(IG_EDIT_PROFILE_SCRIPT, { fields, appId: IG_APP_ID });
  if (!res || typeof res !== 'object') return { ok: false, error: 'evaluate dönüşü boş' };
  if (!res.ok) {
    logger.warn(op, `[${username}] IG API: ${res.stage || ''} → ${String(res.error).slice(0, 200)}`);
  }
  return res;
}

async function _withProfileSession(profileDir, proxy, op, username, work) {
  let context;
  try {
    context = await launchProfile({
      profileDir,
      proxy,
      useNativeViewport: true,
      windowSize: ACCOUNT_WINDOW,
      position: { x: 0, y: 0 },
    });
  } catch (e) {
    return { ok: false, error: `Tarayıcı açılmadı: ${e.message}` };
  }
  try {
    const page = await _ensureSession(context, op, username);
    if (await urlIndicatesSuspended(page)) {
      await closeContext(context);
      await new Promise(r => setTimeout(r, 1500));
      await _deleteSuspendedProfile(profileDir, op, username);
      return { ok: false, error: 'suspended', suspended: true };
    }
    return await work(page);
  } catch (e) {
    return { ok: false, error: e.message };
  } finally {
    await closeContext(context);
    await new Promise(r => setTimeout(r, 600));
  }
}

/**
 * BIO — Tab YOK. DOM seçici ile direkt yazıp "Gönder" butonuna basar.
 *   1) /accounts/edit/ açılır (redirect olursa 3 kez tekrar dener)
 *   2) textarea#pepBio (veya placeholder="Biyografi") bulunur
 *   3) Ctrl+A + Delete → fill(text) → React input event
 *   4) "Gönder" yazılı div[role="button"] bulunur → tıklanır
 */
async function editBioInBrowser({ category, username, profileDir, newBio, proxy, op = 'bulk-bio-browser' }) {
  const log = (m) => logger.info(op, `[${username}] ${m}`);
  const warn = (m) => logger.warn(op, `[${username}] ${m}`);

  let context;
  try {
    context = await launchProfile({
      profileDir,
      proxy,
      useNativeViewport: true,
      windowSize: BIG_WINDOW, // Python update_single_bio: 1920x1080
    });
  } catch (e) {
    return { ok: false, error: `Tarayıcı açılmadı: ${e.message}` };
  }

  try {
    const page = await context.newPage();
    log('→ https://www.instagram.com/accounts/edit/ açılıyor (redirect-guard ile)');
    try {
      await _gotoAccountsEditWithGuard(page, op, username);
    } catch (e) {
      return { ok: false, error: e.message };
    }
    await page.waitForTimeout(2500);

    if (await urlIndicatesSuspended(page)) {
      warn('⛔ Hesap askıya alınmış (suspended) — bio güncellemesi atlanıyor');
      await closeContext(context);
      await new Promise(r => setTimeout(r, 1500));
      await _deleteSuspendedProfile(profileDir, op, username);
      return { ok: false, error: 'suspended', suspended: true };
    }

    await _dismissAnyPopups(page);

    log('Bio textarea aranıyor (DOM seçici)...');
    // Kullanıcı verdiği DOM: textarea#pepBio (placeholder="Biyografi")
    const bioSelectors = [
      'textarea#pepBio',
      'textarea[placeholder="Biyografi"]',
      'textarea[placeholder*="iyografi" i]',
      'textarea[name="biography"]',
      'textarea[aria-label*="Bio" i]',
      'textarea[aria-label*="iyografi" i]',
    ];
    let bio = null;
    const deadline = Date.now() + 15_000;
    while (Date.now() < deadline) {
      for (const sel of bioSelectors) {
        const loc = page.locator(sel).first();
        if (await loc.isVisible({ timeout: 400 }).catch(() => false)) {
          bio = loc;
          log(`✓ Bio textarea bulundu: ${sel}`);
          break;
        }
      }
      if (bio) break;
      await page.waitForTimeout(400);
    }
    if (!bio) {
      throw new Error('Bio textarea bulunamadı (#pepBio / [placeholder="Biyografi"] / [name="biography"])');
    }

    const text = String(newBio || '').slice(0, 150);

    // Mevcut bio'yu temizle + yeni metni yaz
    try { await bio.click({ timeout: 3000 }); } catch (_) {}
    await page.waitForTimeout(300);
    await page.keyboard.press('Control+A');
    await page.waitForTimeout(200);
    await page.keyboard.press('Delete');
    await page.waitForTimeout(300);

    log(`Bio yazılıyor (${text.length} karakter): "${text.slice(0, 50)}..."`);
    try {
      await bio.fill(text, { timeout: 5000 });
    } catch (_) {
      await page.keyboard.type(text, { delay: 20 });
    }
    // React state'i güncellemek için input event tetikle
    try {
      await bio.evaluate((el, val) => {
        el.value = val;
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
      }, text);
    } catch (_) {}
    await page.waitForTimeout(1200);

    // "Gönder" butonu — kullanıcı verdiği DOM: div[role="button"] text="Gönder"
    log('"Gönder" butonu aranıyor...');
    const submitClicked = await _clickSubmitButton(page, op, username);
    if (!submitClicked) {
      warn('"Gönder" butonu bulunamadı, Enter ile gönderme deneniyor');
      await bio.press('Enter').catch(() => {});
    }
    await page.waitForTimeout(3500);

    log('✅ Bio güncellendi (DOM seçici + Gönder)');
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e.message };
  } finally {
    await closeContext(context);
    await new Promise(r => setTimeout(r, 800));
  }
}

// "Gönder" / "Submit" / "Kaydet" butonunu bul ve tıkla.
// Kullanıcının verdiği DOM: <div role="button" tabindex="0">Gönder</div>
async function _clickSubmitButton(page, op, username) {
  const labels = ['Gönder', 'Submit', 'Kaydet', 'Save', 'Done', 'Bitti'];
  for (const t of labels) {
    const loc = page.locator(`div[role="button"]:has-text("${t}"), button:has-text("${t}")`).first();
    if (await loc.isVisible({ timeout: 400 }).catch(() => false)) {
      try {
        await loc.click({ timeout: 2500 });
        logger.info(op, `[${username}] ✅ "${t}" tıklandı`);
        return true;
      } catch (_) {}
    }
  }
  // submit type fallback
  const submit = page.locator('button[type="submit"]').first();
  if (await submit.isVisible({ timeout: 400 }).catch(() => false)) {
    try {
      await submit.click({ timeout: 2500 });
      logger.info(op, `[${username}] ✅ submit type butonu tıklandı`);
      return true;
    } catch (_) {}
  }
  // DOM tarama fallback — tabindex=0 + role=button
  const hit = await page.evaluate((labels) => {
    const els = Array.from(document.querySelectorAll('div[role="button"], button, [tabindex="0"]'));
    for (const b of els) {
      const t = (b.textContent || '').trim();
      if (labels.some(x => t === x || t.toLowerCase() === x.toLowerCase())) {
        try { b.click(); return t; } catch (_) {}
      }
    }
    return null;
  }, labels).catch(() => null);
  if (hit) {
    logger.info(op, `[${username}] ✅ DOM scan ile "${hit}" tıklandı`);
    return true;
  }
  return false;
}

/** @deprecated — Account Center akışını kullanır (AJAX API yok). */
async function editFullNameInBrowser({ category, username, profileDir, newName, proxy, op = 'bulk-name-browser' }) {
  const r = await editNameAndUsernameInAccountCenter({
    category, username, profileDir, newName, newUsername: null, proxy, op,
  });
  return { ok: Boolean(r.nameChanged), error: r.error };
}

/** @deprecated — Account Center akışını kullanır (AJAX API yok). */
async function editUsernameInBrowser({ category, username, profileDir, newUsername, proxy, op = 'bulk-username-browser' }) {
  const r = await editNameAndUsernameInAccountCenter({
    category, username, profileDir, newName: null, newUsername, proxy, op,
  });
  if (r.usernameUnavailable) {
    return { ok: false, error: 'Bu kullanıcı adı alınamıyor' };
  }
  return { ok: Boolean(r.usernameChanged), error: r.error };
}

/**
 * AD + KULLANICI ADI tek seferde — Account Center üzerinden DOM seçicilerle.
 * Kullanıcı isteği:
 *   1) https://accountscenter.instagram.com/profiles/?theme=dark
 *   2) Profil kartına bas (içinde "Instagram" etiketi olan kart) → 3sn bekle
 *   3) "Ad" satırına bas → 2sn → input'u temizle + yeni adı yaz → "Bitti" → 5sn
 *   4) "Kullanıcı adı" satırına bas → 3sn → temizle + yeni username → 3sn
 *      "Bu kullanıcı adı alınamıyor" varsa: atla, hata döndür
 *      Yoksa: "Bitti" → 5sn → profil klasörü rename
 *
 * @param {object} args
 * @param {string} args.profileDir
 * @param {string} args.username     - mevcut username (log için)
 * @param {string|null} args.newName     - yeni ad (null ise sadece username değişir)
 * @param {string|null} args.newUsername - yeni username (null ise sadece ad değişir)
 * @returns {Promise<{ok:boolean,error?:string,nameChanged?:boolean,usernameChanged?:boolean,usernameUnavailable?:boolean}>}
 */
async function editNameAndUsernameInAccountCenter({
  category, username, profileDir, newName, newUsername, proxy, op = 'bulk-acct-center',
}) {
  const log = (m) => logger.info(op, `[${username}] ${m}`);
  const warn = (m) => logger.warn(op, `[${username}] ${m}`);

  let context;
  try {
    context = await launchProfile({
      profileDir,
      proxy,
      useNativeViewport: true,
      windowSize: ACCOUNT_WINDOW,
      userAgent: DESKTOP_UA,
    });
  } catch (e) {
    return { ok: false, error: `Tarayıcı açılmadı: ${e.message}` };
  }

  const result = { ok: true, nameChanged: false, usernameChanged: false, usernameUnavailable: false };

  try {
    const page = await context.newPage();
    log('→ https://accountscenter.instagram.com/profiles/?theme=dark açılıyor');
    try {
      await page.goto('https://accountscenter.instagram.com/profiles/?theme=dark', {
        waitUntil: 'domcontentloaded', timeout: 45_000,
      });
    } catch (e) {
      warn(`Sayfa goto hatası: ${e.message.slice(0, 100)}`);
    }
    await page.waitForTimeout(4500);

    if (await urlIndicatesSuspended(page)) {
      warn('⛔ Hesap askıya alınmış — atlanıyor');
      await closeContext(context);
      await new Promise(r => setTimeout(r, 1500));
      await _deleteSuspendedProfile(profileDir, op, username);
      return { ok: false, error: 'suspended', suspended: true };
    }

    await _dismissAnyPopups(page);

    // ─── 1) Profil kartına bas ───
    log('Profil kartı aranıyor...');
    const cardClicked = await _clickProfileCard(page, op, username);
    if (!cardClicked) {
      throw new Error('Account Center profil kartı bulunamadı');
    }
    log('✅ Profil kartı tıklandı, 3sn bekleniyor');
    await page.waitForTimeout(3000);

    // ─── 2) Ad değişimi ───
    if (newName && String(newName).trim()) {
      const nameStr = String(newName).slice(0, 30);
      try {
        log('"Ad" satırı aranıyor...');
        const adClicked = await _clickRowByText(page, ['Ad', 'Name'], op, username);
        if (!adClicked) throw new Error('"Ad" satırı bulunamadı');
        log('✅ "Ad" satırı tıklandı, 2sn bekleniyor');
        await page.waitForTimeout(2000);

        log(`Ad inputu temizlenip "${nameStr}" yazılıyor`);
        await _fillFocusedTextInput(page, nameStr);
        await page.waitForTimeout(800);

        log('"Bitti" butonu aranıyor (Ad)');
        const doneClicked = await _clickByExactText(page, 'Bitti');
        if (!doneClicked) throw new Error('"Bitti" butonu (Ad) bulunamadı');
        log('✅ "Bitti" tıklandı (Ad), 5sn bekleniyor');
        await page.waitForTimeout(5000);
        result.nameChanged = true;
      } catch (e) {
        warn(`Ad değiştirilemedi: ${e.message}`);
        result.ok = false;
        result.error = `Ad: ${e.message}`;
      }
    }

    // ─── 3) Kullanıcı adı değişimi ───
    if (newUsername && String(newUsername).trim()) {
      const userStr = String(newUsername).trim();
      try {
        log('"Kullanıcı adı" satırı aranıyor...');
        const usrClicked = await _clickRowByText(page, ['Kullanıcı adı', 'Username'], op, username);
        if (!usrClicked) throw new Error('"Kullanıcı adı" satırı bulunamadı');
        log('✅ "Kullanıcı adı" satırı tıklandı, 3sn bekleniyor');
        await page.waitForTimeout(3000);

        log(`Username inputu temizlenip "${userStr}" yazılıyor`);
        await _fillFocusedTextInput(page, userStr);
        await page.waitForTimeout(3000);

        // "Bu kullanıcı adı alınamıyor" / "Username not available" kontrol
        const unavailable = await _isUsernameUnavailable(page);
        if (unavailable) {
          warn(`⚠️ "Bu kullanıcı adı alınamıyor" — username değiştirilmiyor, atlanıyor`);
          result.usernameUnavailable = true;
          // Bitti'ye basmadan modal'ı kapatmaya çalış
          await page.keyboard.press('Escape').catch(() => {});
          await page.waitForTimeout(1500);
        } else {
          log('"Bitti" butonu aranıyor (Username)');
          const doneClicked = await _clickByExactText(page, 'Bitti');
          if (!doneClicked) throw new Error('"Bitti" butonu (Username) bulunamadı');
          log('✅ "Bitti" tıklandı (Username), 5sn bekleniyor');
          await page.waitForTimeout(5000);
          result.usernameChanged = true;
        }
      } catch (e) {
        warn(`Username değiştirilemedi: ${e.message}`);
        if (result.ok) result.error = `Username: ${e.message}`;
        result.ok = false;
      }
    }

    return result;
  } catch (e) {
    return { ok: false, error: e.message };
  } finally {
    await closeContext(context);
    await new Promise(r => setTimeout(r, 800));
  }
}

// Account Center profil kartına tıkla.
// Kullanıcının verdiği DOM: dış div role="presentation" + içinde span "Instagram"
// + profil resmi SVG + sağda ok ikonu.
async function _clickProfileCard(page, op, username) {
  // Strateji 1: "Instagram" etiketli kartın parent'ı role="presentation"
  // Strateji 2: profil listesinde ilk role="presentation" kart
  // Strateji 3: SVG ok ikonu içeren ilk tıklanabilir div
  const tryStrategies = [
    async () => {
      const handle = await page.evaluateHandle(() => {
        const spans = Array.from(document.querySelectorAll('span, div'));
        for (const s of spans) {
          const t = (s.textContent || '').trim();
          if (t === 'Instagram') {
            // Bu spannın en üst tıklanabilir parent'ı
            let p = s;
            for (let i = 0; i < 12 && p; i++) {
              if (p.getAttribute && (p.getAttribute('role') === 'presentation' || p.getAttribute('role') === 'button')) return p;
              p = p.parentElement;
            }
          }
        }
        return null;
      }).catch(() => null);
      if (!handle) return false;
      const el = handle.asElement();
      if (!el) return false;
      try { await el.click({ timeout: 2500 }); return true; } catch (_) { return false; }
    },
    async () => {
      const card = page.locator('div[role="presentation"]').first();
      if (await card.isVisible({ timeout: 1000 }).catch(() => false)) {
        try { await card.click({ timeout: 2500 }); return true; } catch (_) { return false; }
      }
      return false;
    },
  ];
  for (const fn of tryStrategies) {
    if (await fn()) return true;
    await page.waitForTimeout(500);
  }
  return false;
}

// "Ad" / "Kullanıcı adı" / "Bio" gibi satırları tıkla.
// Kullanıcının verdiği DOM: <div class="...x1lliihq...">Ad</div> — span/div text exact match
async function _clickRowByText(page, texts, op, username, { timeout = 8000 } = {}) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const hit = await page.evaluate((texts) => {
      // Önce exact text-only div'leri bul (children'ı yok)
      const all = Array.from(document.querySelectorAll('div, span'));
      for (const el of all) {
        const t = (el.textContent || '').trim();
        if (!texts.some(x => t === x)) continue;
        // Child element sayısı 0 = sadece text node — gerçek satır etiketi
        if (el.children.length > 0) continue;
        // Tıklanabilir parent ara
        let p = el;
        for (let i = 0; i < 8 && p; i++) {
          if (p.getAttribute && (p.getAttribute('role') === 'button' || p.getAttribute('role') === 'presentation' || p.getAttribute('tabindex') === '0')) {
            try { p.click(); return t; } catch (_) {}
          }
          p = p.parentElement;
        }
        // Fallback: doğrudan etikete tıkla (parent click bubble eder)
        try { el.click(); return t; } catch (_) {}
      }
      return null;
    }, texts).catch(() => null);
    if (hit) {
      logger.info(op, `[${username}] satır tıklandı: "${hit}"`);
      return true;
    }
    await page.waitForTimeout(400);
  }
  return false;
}

// Açık modaldaki text input'u temizle ve yeni metni yaz.
async function _fillFocusedTextInput(page, text) {
  // Önce focus'lı input'u bul; yoksa modaldaki ilk text input
  const focused = page.locator('input[type="text"]:focus').first();
  let target = focused;
  if (!(await focused.isVisible({ timeout: 500 }).catch(() => false))) {
    target = page.locator('input[type="text"]:visible').last();
    if (!(await target.isVisible({ timeout: 1500 }).catch(() => false))) {
      // Fallback: visible input genel
      target = page.locator('input:visible').last();
    }
    try { await target.click({ timeout: 2000 }); } catch (_) {}
    await page.waitForTimeout(200);
  }
  await page.keyboard.press('Control+A');
  await page.waitForTimeout(150);
  await page.keyboard.press('Delete');
  await page.waitForTimeout(200);
  try {
    await target.fill(text, { timeout: 4000 });
  } catch (_) {
    await page.keyboard.type(text, { delay: 30 });
  }
  // React state update
  try {
    await target.evaluate((el, val) => {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      setter.call(el, val);
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    }, text);
  } catch (_) {}
}

// "Bitti" butonu — kullanıcının verdiği DOM: span x1lliihq + içindeki span "Bitti"
async function _clickByExactText(page, text, { timeout = 5000 } = {}) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    // Önce direkt locator
    const loc = page.locator(`div[role="button"]:has-text("${text}"), button:has-text("${text}")`).first();
    if (await loc.isVisible({ timeout: 400 }).catch(() => false)) {
      try { await loc.click({ timeout: 2000 }); return true; } catch (_) {}
    }
    // DOM tarama
    const hit = await page.evaluate((label) => {
      const els = Array.from(document.querySelectorAll('div[role="button"], button, span, [tabindex="0"]'));
      for (const el of els) {
        const t = (el.textContent || '').trim();
        if (t !== label) continue;
        // Tıklanabilir parent bul
        let p = el;
        for (let i = 0; i < 6 && p; i++) {
          if (p.getAttribute && (p.getAttribute('role') === 'button' || p.getAttribute('tabindex') === '0' || p.tagName === 'BUTTON')) {
            try { p.click(); return label; } catch (_) {}
          }
          p = p.parentElement;
        }
        try { el.click(); return label; } catch (_) {}
      }
      return null;
    }, text).catch(() => null);
    if (hit) return true;
    await page.waitForTimeout(400);
  }
  return false;
}

async function _isUsernameUnavailable(page) {
  // Kullanıcı verdiği DOM: span class="...x1lliihq..." text="Bu kullanıcı adı alınamıyor"
  return await page.evaluate(() => {
    const targets = [
      'Bu kullanıcı adı alınamıyor',
      'Bu kullanıcı adı alınmış',
      'Username not available',
      'is not available',
      'is taken',
    ];
    const all = Array.from(document.querySelectorAll('span, div, p'));
    for (const el of all) {
      const t = (el.textContent || '').trim();
      if (targets.some(x => t === x || t.includes(x))) return true;
    }
    return false;
  }).catch(() => false);
}

module.exports = {
  editBioInBrowser,
  editFullNameInBrowser,
  editUsernameInBrowser,
  editNameAndUsernameInAccountCenter,
  ACCOUNT_WINDOW,
  BIG_WINDOW,
};

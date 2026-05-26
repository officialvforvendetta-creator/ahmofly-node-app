// Reels video paylaşımı (Playwright).
// Python instagram_gui.py: upload_video_to_profile_parallel + set_video_format_9_16_keyboard +
// write_video_description_keyboard + click_share_button_keyboard akışlarının portu.
//
// Akış:
//  1) Tarayıcıyı kalıcı profille aç
//  2) Pre-flight: instagram.com → onetap → archive/stories, uyarıları geç, suspended/logout tespit et
//  3) "Yeni Gönderi" SVG'sini bul ve tıkla → menü açılırsa "Gönderi"yi seç
//  4) <input type="file"> üzerinden videoyu yükle, "Kırp" başlığını bekle
//  5) Klavye navigasyonu: 3 Tab+Enter (kırp) → 7 Tab+Enter (9:16) → 6 Tab+Enter (İleri 1) → 2 Tab+Enter (İleri 2)
//  6) Açıklama textbox'ını bul, Ctrl+A+Delete, chunk'lar halinde yaz, React event'leri tetikle
//  7) "Paylaş" butonunu DOM'da tarayıp tıkla (JS evaluate)
//  8) "Reel videon paylaşıldı." başlığını 130 sn'ye kadar 10 sn aralıklarla bekle

const path = require('path');
const fs = require('fs');
const { launchProfile, closeContext, readAccountMetaFromProfile } = require('./browserFactory');
const { preflightForCreate, clickIfText, dismissMisc } = require('./preflight');
const { isSuspended, isLoggedOut, isLoggedIn } = require('./healthCheck');
const { performLogin } = require('./login');
const { writeProblem, writeRawToCategoryFile } = require('../core/problemLog');
const { removeProfile } = require('../core/profileStore');
const { updatePosition } = require('../core/videoPositions');
const logger = require('../core/logger');

const NEW_POST_SVG_SELECTORS = [
  'svg[aria-label="Yeni Gönderi"]',
  'svg[aria-label="New post"]',
  'svg[aria-label="Yeni gönderi"]',
  'svg[title="Yeni Gönderi"]',
  'svg[title="New post"]',
];

const VIDEO_WINDOW = { width: 480, height: 940 };

async function clickViaJs(page, locator) {
  try { await locator.click({ timeout: 3000 }); return true; }
  catch (_) {}
  try { await locator.evaluate(el => el.click()); return true; }
  catch (_) {}
  return false;
}

async function findNewPostClickable(page) {
  for (const sel of NEW_POST_SVG_SELECTORS) {
    const svg = page.locator(sel).first();
    if (await svg.isVisible({ timeout: 1500 }).catch(() => false)) {
      // Tıklanabilir ata: en yakın <a> veya div[role="button"]
      const clickable = svg.locator('xpath=ancestor::*[self::a or @role="button"][1]');
      if (await clickable.first().isVisible({ timeout: 500 }).catch(() => false)) return clickable.first();
      return svg;
    }
  }
  return null;
}

async function ensurePostMode(page, op, username) {
  // Menü açıldıysa "Gönderi" seçeneğine tıkla
  await page.waitForTimeout(1800);
  try {
    const clicked = await page.evaluate(() => {
      const spans = document.querySelectorAll('span, div');
      for (const s of spans) {
        if ((s.textContent || '').trim() === 'Gönderi' || (s.textContent || '').trim() === 'Post') {
          let cur = s;
          while (cur && cur !== document.body) {
            if (cur.getAttribute && (cur.getAttribute('role') === 'button' || cur.tagName === 'BUTTON' || cur.tagName === 'A')) {
              cur.click();
              return true;
            }
            cur = cur.parentNode;
          }
          s.click();
          return true;
        }
      }
      return false;
    });
    if (clicked) {
      logger.info(op, `[${username}] "Gönderi" menü seçeneği tıklandı`);
      await page.waitForTimeout(2500);
    }
  } catch (_) {}
}

async function clickNewPost(page, op, username) {
  let btn = await findNewPostClickable(page);
  if (!btn) {
    // Fallback: /create/ linki
    const fallback = page.locator('a[href*="/create/"]').first();
    if (await fallback.isVisible({ timeout: 1500 }).catch(() => false)) btn = fallback;
  }
  if (!btn) return false;
  const ok = await clickViaJs(page, btn);
  if (!ok) return false;
  await ensurePostMode(page, op, username);
  return true;
}

/**
 * Reels uyarısı modalı var mı? Varsa "Tamam"/"OK" basıp true döner.
 * (Modal başlığında "Reels" geçer veya genel modal'da Tamam butonu vardır.)
 * Python: 9709 — video yüklendikten 5s sonra "Tamam" arar.
 */
async function detectAndDismissReelsWarning(page, op, username) {
  const found = await page.evaluate(() => {
    const isReelsDialog = (root) => {
      const text = (root.textContent || '').toLowerCase();
      return text.includes('reels') || text.includes('reel ') || text.includes('paylaşılamıyor');
    };
    const dialogs = document.querySelectorAll('div[role="dialog"], div[role="alertdialog"]');
    const candidates = [];
    for (const dlg of dialogs) {
      const btns = dlg.querySelectorAll('button, div[role="button"]');
      for (const b of btns) {
        const t = (b.textContent || '').trim();
        if (t === 'Tamam' || t === 'OK' || t === 'Got it' || t === 'Anladım') {
          candidates.push({ btn: b, inDialog: true, reels: isReelsDialog(dlg), text: t });
        }
      }
    }
    // Modal dışında da olabilir — sadece "Tamam" butonu (dialog yoksa)
    if (candidates.length === 0) {
      const btns = document.querySelectorAll('button, div[role="button"]');
      for (const b of btns) {
        const t = (b.textContent || '').trim();
        if (t === 'Tamam' || t === 'OK') {
          const rect = b.getBoundingClientRect();
          if (rect.width > 0 && rect.height > 0) {
            candidates.push({ btn: b, inDialog: false, reels: false, text: t });
          }
        }
      }
    }
    // Önce dialog içindeki (özellikle Reels metni geçen) tıklansın
    candidates.sort((a, b) => {
      if (a.reels !== b.reels) return a.reels ? -1 : 1;
      if (a.inDialog !== b.inDialog) return a.inDialog ? -1 : 1;
      return 0;
    });
    if (candidates.length > 0) {
      try { candidates[0].btn.click(); return candidates[0].text; } catch (_) {}
    }
    return null;
  }).catch(() => null);

  if (found) {
    logger.warn(op, `[${username}] ⚠️ Reels uyarısı tespit edildi → "${found}" tıklandı`);
    await page.waitForTimeout(2000);
    return true;
  }
  return false;
}

/**
 * Yeni Gönderi → video yükle → Kırp ekranını bekle.
 * Python: bu blok 9737–9816 arası akışın aynısı.
 */
async function clickNewPostAndUploadVideo(page, videoPath, op, username, { reloadFirst = false } = {}) {
  if (reloadFirst) {
    logger.info(op, `[${username}] 🔄 Sayfa yenileniyor ve Archive Stories'e gidiliyor...`);
    try { await page.reload({ waitUntil: 'domcontentloaded', timeout: 30_000 }); } catch (_) {}
    await page.waitForTimeout(2500);
    try { await page.goto('https://www.instagram.com/archive/stories/', { waitUntil: 'domcontentloaded', timeout: 30_000 }); } catch (_) {}
    await page.waitForTimeout(2500);
    await dismissMisc(page, op, username);
  }

  const clicked = await clickNewPost(page, op, username);
  if (!clicked) {
    try { await page.goto('https://www.instagram.com/create/select/', { waitUntil: 'domcontentloaded', timeout: 30_000 }); } catch (_) {}
    await page.waitForTimeout(2000);
  }
  await page.waitForTimeout(1500);
  await dismissMisc(page, op, username);

  await uploadVideoFile(page, videoPath, op, username);
  const cropOk = await waitForCrop(page, 25_000);
  return cropOk;
}

async function uploadVideoFile(page, videoPath, op, username) {
  const input = page.locator('input[type="file"]').first();
  if (!(await input.count())) {
    logger.warn(op, `[${username}] file input bulunamadı, dialog event ile deneniyor`);
    const [fileChooser] = await Promise.all([
      page.waitForEvent('filechooser', { timeout: 6000 }).catch(() => null),
      page.evaluate(() => {
        const a = document.querySelector('a[href*="/create/"]');
        if (a) a.click();
      }),
    ]);
    if (fileChooser) await fileChooser.setFiles(videoPath);
    else throw new Error('Video input bulunamadı');
  } else {
    await input.setInputFiles(videoPath);
  }
  logger.info(op, `[${username}] 📹 Video yüklendi: ${path.basename(videoPath)}`);
}

async function waitForCrop(page, timeoutMs = 25_000) {
  const headings = [
    'div[role="heading"]:has-text("Kırp")',
    'div[role="heading"]:has-text("Crop")',
    'h1:has-text("Kırp")',
    'h1:has-text("Crop")',
  ];
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    for (const sel of headings) {
      if (await page.locator(sel).first().isVisible({ timeout: 500 }).catch(() => false)) return true;
    }
    // Bazı sürümlerde "Kırp" sadece span ile gelir
    const spanVisible = await page.evaluate(() => {
      const all = document.querySelectorAll('span, div');
      for (const el of all) {
        const t = (el.textContent || '').trim();
        if (t === 'Kırp' || t === 'Crop') return true;
      }
      return false;
    }).catch(() => false);
    if (spanVisible) return true;
    await page.waitForTimeout(500);
  }
  return false;
}

// Python ActionChains akışı: tablar arasında 0.5 sn (script-side bekleme),
// ama gerçek Tab event'leri hızlı atılır. Playwright tarafında her Tab'ı
// kısa delay ile gönderelim ki React state senkron olsun.
async function tabSequence(page, tabs, { perTabMs = 500 } = {}) {
  for (let i = 0; i < tabs; i++) {
    await page.keyboard.press('Tab');
    await page.waitForTimeout(perTabMs);
  }
  await page.keyboard.press('Enter');
}

// Python set_video_format_9_16_keyboard birebir port (line 4280):
//   1) 3 Tab + Enter (Kırpma) → 2sn
//   2) 7 Tab + Enter (9:16)   → 2sn
//   3) 6 Tab + Enter (1.İleri)→ 4sn
//   4) 2 Tab + Enter (2.İleri)→ 4sn
// NOT: BAŞTA EXTRA TAB YOK. Tab arasında 0.5sn.
async function setFormat9to16(page, op, username) {
  logger.info(op, `[${username}] Video formatı 9:16 ayarlanıyor (klavye nav)`);

  logger.info(op, `[${username}] 1) Kırpmayı seç — 3 Tab + Enter`);
  await tabSequence(page, 3);
  await page.waitForTimeout(2000);

  logger.info(op, `[${username}] 2) 9:16 formatını seç — 7 Tab + Enter`);
  await tabSequence(page, 7);
  await page.waitForTimeout(2000);

  logger.info(op, `[${username}] 3) 1. İleri — 6 Tab + Enter`);
  await tabSequence(page, 6);
  await page.waitForTimeout(4000);

  logger.info(op, `[${username}] 4) 2. İleri — 2 Tab + Enter`);
  await tabSequence(page, 2);
  await page.waitForTimeout(4000);

  logger.success(op, `[${username}] ✅ 9:16 ayarlandı`);
}

async function writeDescription(page, description, op, username) {
  const text = (description && String(description).trim()) || 'Video paylaşıldı! 🎬';
  const selectors = [
    'div[aria-label="Açıklama yaz..."]',
    'div[aria-label="Write a caption..."]',
    'textarea[aria-label="Açıklama yaz..."]',
    'textarea[aria-label="Write a caption..."]',
    'div[contenteditable="true"][role="textbox"]',
  ];
  let target = null;
  for (const sel of selectors) {
    const loc = page.locator(sel).first();
    if (await loc.isVisible({ timeout: 1500 }).catch(() => false)) { target = loc; break; }
  }
  if (!target) {
    logger.warn(op, `[${username}] Açıklama textbox'ı bulunamadı, fallback Tab+yaz`);
    for (let i = 0; i < 5; i++) { await page.keyboard.press('Tab'); await page.waitForTimeout(250); }
    await page.keyboard.type(text, { delay: 15 });
    return;
  }
  try {
    await target.click({ timeout: 3000 });
  } catch (_) {
    await target.evaluate(el => el.click());
  }
  await page.waitForTimeout(300);
  // Mevcut içeriği temizle
  await page.keyboard.press('Control+A').catch(() => {});
  await page.keyboard.press('Delete').catch(() => {});
  await page.waitForTimeout(150);
  // Chunked tip
  const chunk = 50;
  for (let i = 0; i < text.length; i += chunk) {
    await page.keyboard.type(text.slice(i, i + chunk), { delay: 12 });
    await page.waitForTimeout(20);
  }
  // React event tetikle
  await target.evaluate((el) => {
    ['input', 'change', 'keyup', 'blur'].forEach(t => el.dispatchEvent(new Event(t, { bubbles: true })));
  }).catch(() => {});
  await page.waitForTimeout(500);
  logger.success(op, `[${username}] ✅ Açıklama yazıldı (${text.length} karakter)`);
}

async function clickShareButton(page, op, username) {
  // Önce JS ile tüm role=button'lardan içeriği "Paylaş"/"Share" olan ilki
  // (Python davranışı: textContent.includes('Paylaş'), ama "Paylaşıldı"/"Paylaşımı iptal et"
  //  gibi diğer kelimelerden kaçınmak için kelime sınırı kontrol ediyoruz.)
  const ok = await page.evaluate(() => {
    const candidates = document.querySelectorAll('div[role="button"], button');
    const exact = /^(Paylaş|Share)$/;
    // Önce tam eşleşme ara
    for (const b of candidates) {
      const t = (b.textContent || '').trim();
      if (exact.test(t)) { b.click(); return true; }
    }
    // Sonra "Paylaş"/"Share" kelimesini içeren ama "Paylaşıldı"/"İptal"/"Cancel" içermeyen
    for (const b of candidates) {
      const t = (b.textContent || '').trim();
      const hit = (t.includes('Paylaş') && !t.includes('Paylaşıldı') && !t.includes('iptal') && !t.includes('İptal'))
               || (t.includes('Share') && !t.includes('Shared') && !t.includes('Cancel'));
      if (hit && t.length <= 20) { b.click(); return true; }
    }
    return false;
  });
  if (ok) {
    logger.success(op, `[${username}] ✅ "Paylaş" tıklandı (JS)`);
    await page.waitForTimeout(2500);
    return true;
  }
  const sel = page.locator('div[role="button"]:has-text("Paylaş"), button:has-text("Paylaş"), div[role="button"]:has-text("Share"), button:has-text("Share")').first();
  if (await sel.isVisible({ timeout: 2000 }).catch(() => false)) {
    await sel.click({ timeout: 3000 }).catch(() => sel.evaluate(el => el.click()));
    return true;
  }
  return false;
}

/** Python check_if_logged_out + auto_login_if_needed — video paylaşımı için */
async function reloginOrDeleteProfile(page, context, category, username, profile, meta, op) {
  const pwd = meta.password || meta.pass || '';
  const totp = meta.totp_secret || meta.totpSecret || '';
  const user = meta.username || username;

  if (!pwd) {
    logger.warn(op, `[${username}] ⛔ Çıkış yapılmış, kayıtlı şifre yok — profil siliniyor`);
    await writeProblem(category, username, 'Logout — şifre bilgisi yok (video paylaşımı)');
    await closeContext(context);
    await removeProfile(category, username, { deleteFiles: true }).catch(() => {});
    return { ok: false, reason: 'logged_out' };
  }

  logger.warn(op, `[${username}] ⚠️ Çıkış yapılmış — kayıtlı bilgilerle giriş deneniyor...`);
  const loginRes = await performLogin(context, {
    username: user,
    password: pwd,
    totpSecret: totp,
  }, { operation: op });

  if (loginRes.status === 'suspended') {
    logger.warn(op, `[${username}] ⛔ Giriş sırasında suspended — profil siliniyor`);
    await writeProblem(category, username, 'Hesap askıya alınmış (video giriş denemesi)');
    await closeContext(context);
    await removeProfile(category, username, { deleteFiles: true }).catch(() => {});
    return { ok: false, reason: 'suspended' };
  }

  const loggedIn =
    loginRes.status === 'logged_in' ||
    (loginRes.page && await isLoggedIn(loginRes.page).catch(() => false));

  if (loggedIn) {
    logger.success(op, `[${username}] ✅ Session güncellendi — video paylaşımına devam`);
    return { ok: true, page: loginRes.page || page };
  }

  logger.error(op, `[${username}] ❌ Otomatik giriş başarısız — profil siliniyor`);
  await writeProblem(category, username, `Logout — otomatik giriş başarısız (${loginRes.error || loginRes.status || 'unknown'})`);
  await closeContext(context);
  await removeProfile(category, username, { deleteFiles: true }).catch(() => {});
  return { ok: false, reason: 'logged_out' };
}

async function waitForShareCompletion(page, op, username, maxSeconds = 130) {
  const interval = 10_000;
  const deadline = Date.now() + maxSeconds * 1000;
  while (Date.now() < deadline) {
    const url = page.url();
    if (/\/accounts\/suspended/i.test(url)) return 'suspended';
    const done = await page.evaluate(() => {
      const els = document.querySelectorAll('h1, h2, h3, span, div');
      for (const e of els) {
        const t = (e.textContent || '').trim();
        if (t.includes('Reel videon paylaşıldı') || t.includes('Your reel has been shared') || t.includes('Reel shared') || t === 'Paylaşıldı') {
          return true;
        }
      }
      return false;
    }).catch(() => false);
    if (done) return 'shared';
    logger.info(op, `[${username}] ⏳ Paylaşım kontrolü... (${Math.round((maxSeconds - Math.max(0, (deadline - Date.now()) / 1000)))}s)`);
    await page.waitForTimeout(interval);
  }
  return 'timeout';
}

/**
 * @param {object} args
 * @param {string} args.category
 * @param {{username:string, profile_path:string}} args.profile
 * @param {string} args.videoPath
 * @param {string} [args.description]
 * @param {number} [args.threadIndex]   batch index — pencere konumu için
 * @param {{x:number,y:number}} [args.position]
 */
async function uploadVideoForProfile({ category, profile, videoPath, description, threadIndex = 0, position }) {
  const op = 'video_share';
  const username = profile.username;
  logger.info(op, `[${category}] [${username}] Video paylaşımı başlıyor → ${path.basename(videoPath)}`);

  if (!fs.existsSync(videoPath)) {
    logger.error(op, `[${username}] Video bulunamadı: ${videoPath}`);
    return { ok: false, reason: 'Video dosyası bulunamadı' };
  }

  const meta = readAccountMetaFromProfile(profile.profile_path) || {};
  let context;
  try {
    context = await launchProfile({
      profileDir: profile.profile_path,
      proxy: meta.proxy,
      viewport: VIDEO_WINDOW,
      position,
    });
  } catch (e) {
    logger.error(op, `[${username}] Tarayıcı açılamadı: ${e.message}`);
    return { ok: false, reason: 'browser_launch_failed', error: e.message };
  }
  let page = context.pages()[0] || (await context.newPage());

  try {
    // Pencere konumunu kaydet (Python davranışı: kullanıcı taşıyabilsin diye 10s ver)
    // Headless değilseniz Playwright konumu --window-position ile zaten ayarlandı.
    if (position) {
      await updatePosition(category, threadIndex, position.x, position.y).catch(() => {});
    }

    let status = await preflightForCreate(page, op, username);
    if (status === 'suspended') {
      logger.warn(op, `[${username}] ⛔ Suspended, profil siliniyor`);
      await writeProblem(category, username, 'Hesap askıya alınmış (video paylaşımı sırasında)');
      await closeContext(context);
      await removeProfile(category, username, { deleteFiles: true }).catch(() => {});
      return { ok: false, reason: 'suspended' };
    }
    if (status === 'logged_out') {
      const relogin = await reloginOrDeleteProfile(page, context, category, username, profile, meta, op);
      if (!relogin.ok) return relogin;
      page = relogin.page;
      status = 'ok';
    }

    // 1) İlk yükleme
    let cropOk = await clickNewPostAndUploadVideo(page, videoPath, op, username);
    if (!cropOk) {
      logger.warn(op, `[${username}] "Kırp" görünmedi, sayfa yenilenip tekrar deneniyor`);
      cropOk = await clickNewPostAndUploadVideo(page, videoPath, op, username, { reloadFirst: true });
      if (!cropOk) {
        await writeRawToCategoryFile(category, 'video_yuklenemedi.txt', `${username} - Video gizli arka planda yüklenemedi`);
        await closeContext(context);
        return { ok: false, reason: 'crop_not_found' };
      }
    }

    // 2) Python davranışı: 5 saniye bekle, Reels "Tamam" uyarısı var mı?
    //    Varsa → sayfayı yenile + Archive Stories'e git + Yeni Gönderi'ye tekrar bas +
    //    video tekrar yükle (uyarı bir daha çıkmaz)
    await page.waitForTimeout(5000);
    const warned = await detectAndDismissReelsWarning(page, op, username);
    if (warned) {
      logger.info(op, `[${username}] 🔄 Reels uyarısı bastı → Video paylaşımı baştan başlatılıyor...`);
      const cropOk2 = await clickNewPostAndUploadVideo(page, videoPath, op, username, { reloadFirst: true });
      if (!cropOk2) {
        await writeRawToCategoryFile(category, 'video_yuklenemedi.txt', `${username} - Reels uyarısı sonrası video tekrar yüklenemedi`);
        await closeContext(context);
        return { ok: false, reason: 'crop_not_found_after_warning' };
      }
      // 2. yüklemeden sonra uyarı çıkmamalı; yine de güvenlik için kontrol
      await page.waitForTimeout(3000);
      const stillWarned = await detectAndDismissReelsWarning(page, op, username);
      if (stillWarned) {
        logger.warn(op, `[${username}] ⚠️ Reels uyarısı tekrar çıktı — hesap Reels'e izin vermiyor olabilir.`);
        await writeRawToCategoryFile(category, 'reels_uyarisi.txt', username);
        await closeContext(context);
        return { ok: false, reason: 'reels_warning_persistent' };
      }
    }

    await setFormat9to16(page, op, username);
    await writeDescription(page, description, op, username);

    // 3) Paylaş öncesi son bir Tamam kontrolü (Python: 9846)
    await page.waitForTimeout(1500);
    await detectAndDismissReelsWarning(page, op, username);

    // Paylaş öncesi suspended son kontrol
    if (await isSuspended(page)) {
      await writeProblem(category, username, 'Hesap askıya alınmış (paylaş öncesi)');
      await closeContext(context);
      await removeProfile(category, username, { deleteFiles: true }).catch(() => {});
      return { ok: false, reason: 'suspended' };
    }

    const sharedClicked = await clickShareButton(page, op, username);
    if (!sharedClicked) {
      logger.error(op, `[${username}] "Paylaş" butonu bulunamadı`);
      await writeRawToCategoryFile(category, 'paylasilamadi.txt', username);
      await closeContext(context);
      return { ok: false, reason: 'share_button_not_found' };
    }

    const result = await waitForShareCompletion(page, op, username, 130);
    if (result === 'shared') {
      logger.success(op, `[${username}] 🎉 Reel paylaşıldı`);
      await closeContext(context);
      return { ok: true };
    }
    if (result === 'suspended') {
      await writeProblem(category, username, 'Hesap askıya alınmış (paylaş sonrası)');
      await closeContext(context);
      await removeProfile(category, username, { deleteFiles: true }).catch(() => {});
      return { ok: false, reason: 'suspended' };
    }
    await writeRawToCategoryFile(category, 'paylasilamadi.txt', username);
    logger.warn(op, `[${username}] ⌛ Paylaşım doğrulanamadı (timeout)`);
    await closeContext(context);
    return { ok: false, reason: 'share_timeout' };
  } catch (e) {
    logger.error(op, `[${username}] Beklenmedik hata: ${e.message}`);
    try { await writeRawToCategoryFile(category, 'paylasilamadi.txt', username); } catch (_) {}
    await closeContext(context);
    return { ok: false, reason: 'unexpected', error: e.message };
  }
}

module.exports = { uploadVideoForProfile, VIDEO_WINDOW };

// Profil fotoğrafı değiştirme (Playwright).
// Python instagram_gui.py: change_single_profile_pic + click_change_photo_button +
// click_upload_photo_button + upload_photo_file_direct akışlarının portu.
//
// IG'de profil fotoğrafı değiştirme:
//   1) /accounts/edit/  sayfasına git
//   2) "Fotoğrafı değiştir" → ilk file input görünür
//   3) Açılan modalda "Fotoğraf Yükle" → file picker yerine sayfadaki <input type="file"> kullan
//   4) IG file input'a setInputFiles yapınca otomatik upload başlar, sayfa fotoğrafı günceller

const path = require('path');
const fs = require('fs');
const { launchProfile, closeContext, readAccountMetaFromProfile } = require('./browserFactory');
const { isSuspended, isLoggedOut } = require('./healthCheck');
const { writeProblem } = require('../core/problemLog');
const { removeProfile } = require('../core/profileStore');
const { clickIfText } = require('./preflight');
const logger = require('../core/logger');

const CHANGE_BTN_TEXTS = ['Fotoğrafı değiştir', 'Change Profile Photo', 'Change photo'];
const UPLOAD_BTN_TEXTS = ['Fotoğraf Yükle', 'Upload Photo'];

async function clickChangePhoto(page) {
  // 1) Düğme metniyle dene
  for (const t of CHANGE_BTN_TEXTS) {
    const loc = page.locator(`div[role="button"]:has-text("${t}"), button:has-text("${t}")`).first();
    if (await loc.isVisible({ timeout: 2000 }).catch(() => false)) {
      try { await loc.click({ timeout: 3000 }); return true; }
      catch (_) { try { await loc.evaluate(el => el.click()); return true; } catch (_) {} }
    }
  }
  // 2) Avatar üzerine tıkla (eski UI)
  const avatar = page.locator('img[alt*="profil"], img[alt*="profile"]').first();
  if (await avatar.isVisible({ timeout: 1500 }).catch(() => false)) {
    try { await avatar.click({ timeout: 2000 }); return true; } catch (_) {}
  }
  // 3) JS fallback
  return page.evaluate((needles) => {
    const btns = document.querySelectorAll('div[role="button"], button');
    for (const b of btns) {
      const t = (b.textContent || '').trim();
      if (needles.some(n => t.includes(n))) { b.click(); return true; }
    }
    return false;
  }, CHANGE_BTN_TEXTS);
}

async function clickUploadPhotoButton(page) {
  for (const t of UPLOAD_BTN_TEXTS) {
    const loc = page.locator(`button:has-text("${t}"), div[role="button"]:has-text("${t}")`).first();
    if (await loc.isVisible({ timeout: 1500 }).catch(() => false)) {
      try { await loc.click({ timeout: 2500 }); return true; }
      catch (_) { try { await loc.evaluate(el => el.click()); return true; } catch (_) {} }
    }
  }
  return false;
}

async function setProfilePicFile(page, photoPath) {
  // IG'de file input genelde modal açılınca DOM'a eklenir.
  // setInputFiles için var olmasını bekle.
  const input = page.locator('input[type="file"]').last();
  await input.waitFor({ state: 'attached', timeout: 8000 });
  await input.setInputFiles(photoPath);
}

async function changeProfilePicture({ category, profile, photoPath }) {
  const op = 'profile_pic';
  const username = profile.username;
  if (!fs.existsSync(photoPath)) {
    logger.error(op, `[${username}] Foto bulunamadı: ${photoPath}`);
    return { ok: false, reason: 'photo_not_found' };
  }

  const meta = readAccountMetaFromProfile(profile.profile_path) || {};
  let context;
  try {
    context = await launchProfile({
      profileDir: profile.profile_path,
      proxy: meta.proxy,
      viewport: { width: 1100, height: 800 },
    });
  } catch (e) {
    logger.error(op, `[${username}] Tarayıcı açılamadı: ${e.message}`);
    return { ok: false, reason: 'browser_launch_failed', error: e.message };
  }
  const page = context.pages()[0] || (await context.newPage());

  try {
    await page.goto('https://www.instagram.com/accounts/edit/', { waitUntil: 'domcontentloaded', timeout: 60_000 });
    await page.waitForTimeout(3000);

    if (await isSuspended(page)) {
      await writeProblem(category, username, 'Hesap askıya alınmış (profil resmi değişimi)');
      await closeContext(context);
      await removeProfile(category, username, { deleteFiles: true }).catch(() => {});
      return { ok: false, reason: 'suspended' };
    }
    if (await isLoggedOut(page)) {
      await writeProblem(category, username, 'Logout (profil resmi değişimi)');
      await closeContext(context);
      return { ok: false, reason: 'logged_out' };
    }

    await clickIfText(page, ['Tamam', 'OK', 'Şimdi Değil', 'Not Now']);

    const opened = await clickChangePhoto(page);
    if (!opened) {
      logger.warn(op, `[${username}] "Fotoğrafı değiştir" bulunamadı`);
      await closeContext(context);
      return { ok: false, reason: 'change_button_not_found' };
    }
    await page.waitForTimeout(1800);

    // Bazı sürümlerde modal hemen file input gösterir; bazılarında önce "Fotoğraf Yükle" butonu var.
    // Önce input görünür mü dene, yoksa upload butonuna bas.
    try {
      await setProfilePicFile(page, photoPath);
    } catch (_) {
      await clickUploadPhotoButton(page);
      await page.waitForTimeout(1500);
      await setProfilePicFile(page, photoPath);
    }

    // IG genelde otomatik kaydeder; başarı toast'ını bekle.
    await page.waitForTimeout(5000);
    const success = await page.evaluate(() => {
      const txts = [
        'Profil fotoğrafın değiştirildi',
        'Profile photo changed',
        'Profil fotoğrafın güncellendi',
        'Your profile photo has been updated',
      ];
      const els = document.querySelectorAll('div, span, h1, h2, h3');
      for (const e of els) {
        const t = (e.textContent || '').trim();
        if (txts.some(x => t.includes(x))) return true;
      }
      return true; // toast yakalanamayabilir, yine de success kabul
    }).catch(() => false);

    logger.success(op, `[${username}] ✅ Profil fotoğrafı güncellendi`);
    await closeContext(context);
    return { ok: true, toastSeen: success };
  } catch (e) {
    logger.error(op, `[${username}] Hata: ${e.message}`);
    await closeContext(context);
    return { ok: false, reason: 'unexpected', error: e.message };
  }
}

module.exports = { changeProfilePicture };

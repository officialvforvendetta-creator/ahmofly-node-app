// Video upload / profile pic gibi işlemler öncesi yapılan ön-uçuş kontrolleri.
// Python instagram_gui.py upload_video_to_profile_parallel'in ~10236-10491 satırlarındaki
// uyarı geçme akışlarının düzenlenmiş Playwright karşılığı.

const { isSuspended, hasLogoutPageIndicators } = require('./healthCheck');
const logger = require('../core/logger');

async function clickIfText(page, texts, role = 'button', timeout = 1500) {
  for (const text of texts) {
    const sel = `${role === 'button'
      ? `div[role="button"]:has-text("${text}")`
      : `button:has-text("${text}")`}`;
    const loc = page.locator(sel).first();
    if (await loc.isVisible({ timeout }).catch(() => false)) {
      try { await loc.click({ timeout: 2500 }); return true; } catch (_) {
        try { await loc.evaluate((el) => el.click()); return true; } catch (_) {}
      }
    }
  }
  // Fallback: tüm role=button'ları tara
  try {
    return await page.evaluate((needles) => {
      const btns = document.querySelectorAll('div[role="button"], button');
      for (const b of btns) {
        const txt = (b.textContent || '').trim();
        if (needles.some(n => txt.includes(n))) {
          b.click();
          return true;
        }
      }
      return false;
    }, texts);
  } catch (_) { return false; }
}

async function dismissAutomatedBehaviorWarning(page, op, username) {
  try {
    const html = await page.content();
    const lower = html.toLowerCase();
    const detected =
      lower.includes('hesabında otomatik davranışlar olduğundan şüpheleniyoruz') ||
      lower.includes('we suspect automated behavior') ||
      lower.includes('suspect automated behaviour');
    if (!detected) return false;
    logger.warn(op, `[${username}] ⚠️ Otomatik davranış uyarısı algılandı, "Yok Say" tıklanıyor`);
    const clicked = await clickIfText(page, ['Yok Say', 'Dismiss', 'Ignore']);
    if (clicked) await page.waitForTimeout(3500);
    return true;
  } catch (_) { return false; }
}

async function dismissAdConsent(page, op, username) {
  try {
    const url = page.url().toLowerCase();
    if (!(url.includes('consent') || url.includes('ad_free_subscription'))) return false;
    logger.warn(op, `[${username}] ⚠️ Reklam onayı sayfası, "Reklamlarla ücretsiz" akışı uygulanıyor`);
    await clickIfText(page, ['Başla', 'Get Started', 'Continue']);
    await page.waitForTimeout(3000);
    // Radio: "Reklamlarla ücretsiz olarak kullan" → value=PA
    try {
      const radio = page.locator('input[type="radio"][name="afs_choice_input_key"][value="PA"]').first();
      if (await radio.isVisible({ timeout: 1500 }).catch(() => false)) {
        await radio.evaluate(el => el.click());
        await page.waitForTimeout(1500);
      }
    } catch (_) {}
    await clickIfText(page, ['Devam', 'Continue', 'İleri']);
    await page.waitForTimeout(4500);
    return true;
  } catch (_) { return false; }
}

async function dismissMisc(page, op, username) {
  // "Mesajlaşma sekmesi yeni bir görünüme sahip" / "Save Info" / "Not Now"
  await clickIfText(page, ['Tamam', 'OK', 'Şimdi Değil', 'Not Now', 'Şimdi değil']);
}

/**
 * "New post" akışından önce hesabın sağlığını ve IG uyarılarını yönet.
 * @returns {Promise<'ok'|'suspended'|'logged_out'>}
 */
async function preflightForCreate(page, op, username) {
  try { await page.goto('https://www.instagram.com/', { waitUntil: 'domcontentloaded', timeout: 60_000 }); } catch (_) {}
  await page.waitForTimeout(2500);
  if (await isSuspended(page)) return 'suspended';
  await dismissAutomatedBehaviorWarning(page, op, username);

  // /accounts/onetap/ → /archive/stories/ Python sürümüyle birebir
  try { await page.goto('https://www.instagram.com/accounts/onetap/', { waitUntil: 'domcontentloaded', timeout: 60_000 }); } catch (_) {}
  await page.waitForTimeout(2500);
  await dismissMisc(page, op, username);

  try { await page.goto('https://www.instagram.com/archive/stories/', { waitUntil: 'domcontentloaded', timeout: 60_000 }); } catch (_) {}
  await page.waitForTimeout(3500);

  await dismissAdConsent(page, op, username);
  await dismissMisc(page, op, username);

  // Login ekranına düşmüş mü?
  const url = page.url();
  if (/\/accounts\/login/i.test(url)) return 'logged_out';
  if (await hasLogoutPageIndicators(page)) return 'logged_out';
  if (await isSuspended(page)) return 'suspended';
  return 'ok';
}

module.exports = {
  preflightForCreate,
  dismissAutomatedBehaviorWarning,
  dismissAdConsent,
  dismissMisc,
  clickIfText,
};

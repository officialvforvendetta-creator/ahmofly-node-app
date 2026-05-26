// Hikaye beğeni botu (Playwright).
// Python instagram_gui.py: story_like_bot_worker + like_stories_for_profile +
// like_stories_for_profile_parallel karşılığı.
//
// Akış (her profil için):
//  1) Profil için kalıcı Chrome aç → instagram.com
//  2) Login/suspended kontrolü
//  3) Verilen hedef kullanıcılar arasında dolaş:
//     - /stories/<target>/ adresine git
//     - "Hikayeyi Gör" / "View story" butonu varsa tıkla (hikaye yoksa skip)
//     - SVG aria-label="Beğen" / "Like" düğmesini bul, kuşatan div[role="button"]'a tıkla
//     - ESC ile kapat → sonraki hedef

const { launchProfile, closeContext, readAccountMetaFromProfile } = require('./browserFactory');
const { isSuspended, isLoggedOut } = require('./healthCheck');
const { writeProblem } = require('../core/problemLog');
const { removeProfile } = require('../core/profileStore');
const { runBatched } = require('../concurrency/pool');
const logger = require('../core/logger');

const op = 'story-like';

function chunkUsernames(targets, n) {
  // İlk N'ye +1 dağıt
  const out = [];
  const per = Math.floor(targets.length / n);
  const extra = targets.length % n;
  let cur = 0;
  for (let i = 0; i < n; i++) {
    const size = per + (i < extra ? 1 : 0);
    out.push(targets.slice(cur, cur + size));
    cur += size;
  }
  return out;
}

async function viewAndLikeStory(page, log, target) {
  const url = `https://www.instagram.com/stories/${encodeURIComponent(target)}/`;
  try { await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30_000 }); }
  catch (e) { log.warn(`${target} sayfası açılamadı: ${e.message}`); return 'fail'; }
  await page.waitForTimeout(2500);

  // "Hikayeyi Gör" / "View story"
  const viewBtn = page.locator(
    'div[role="button"]:has-text("Hikayeyi Gör"), div[role="button"]:has-text("View story"), button:has-text("View story"), button:has-text("Hikayeyi Gör")'
  ).first();
  if (!(await viewBtn.isVisible({ timeout: 1500 }).catch(() => false))) {
    log.info(`${target} → 📭 hikayesi yok`);
    return 'no_story';
  }
  try { await viewBtn.click({ timeout: 2500 }); }
  catch (_) { try { await viewBtn.evaluate(el => el.click()); } catch (_) {} }
  await page.waitForTimeout(2500);

  // Beğen SVG'sini bul, en yakın div[role=button]'ı tıkla
  const liked = await page.evaluate(() => {
    const svgs = document.querySelectorAll('svg[aria-label="Beğen"], svg[aria-label="Like"]');
    for (const svg of svgs) {
      const btn = svg.closest('div[role="button"], button');
      if (btn) { btn.click(); return true; }
    }
    return false;
  });

  // Kapat (ESC)
  try { await page.keyboard.press('Escape'); } catch (_) {}
  await page.waitForTimeout(1500);

  if (liked) { log.success(`${target} ❤️`); return 'ok'; }
  log.warn(`${target} ❌ beğeni butonu bulunamadı (zaten beğenilmiş olabilir)`);
  return 'fail';
}

async function runForProfile({ category, profile, targets, threadIndex = 0 }) {
  const username = profile.username;
  const log = {
    info: m => logger.info(op, `[${username}] ${m}`),
    success: m => logger.success(op, `[${username}] ${m}`),
    warn: m => logger.warn(op, `[${username}] ${m}`),
    error: m => logger.error(op, `[${username}] ${m}`),
  };

  const meta = readAccountMetaFromProfile(profile.profile_path) || {};
  let context;
  try {
    context = await launchProfile({
      profileDir: profile.profile_path,
      proxy: meta.proxy,
      viewport: { width: 480, height: 940 },
      position: { x: threadIndex * 500, y: 0 },
    });
  } catch (e) {
    log.error(`Tarayıcı açılamadı: ${e.message}`);
    return { ok: 0, fail: targets.length, noStory: 0 };
  }
  const page = context.pages()[0] || (await context.newPage());

  const counts = { ok: 0, fail: 0, noStory: 0 };
  try {
    await page.goto('https://www.instagram.com/', { waitUntil: 'domcontentloaded', timeout: 60_000 }).catch(() => {});
    await page.waitForTimeout(2500);

    if (await isSuspended(page)) {
      log.error('Suspended, profil siliniyor');
      await writeProblem(category, username, 'Suspended (story like sırasında)');
      await closeContext(context);
      await removeProfile(category, username, { deleteFiles: true }).catch(() => {});
      return counts;
    }
    if (await isLoggedOut(page)) {
      log.warn('Logout, devam edilemiyor');
      await writeProblem(category, username, 'Logout (story like sırasında)');
      await closeContext(context);
      return counts;
    }

    for (let i = 0; i < targets.length; i++) {
      const t = targets[i];
      log.info(`👤 ${i + 1}/${targets.length} - ${t}`);
      try {
        const r = await viewAndLikeStory(page, log, t);
        if (r === 'ok') counts.ok++;
        else if (r === 'no_story') counts.noStory++;
        else counts.fail++;
      } catch (e) { counts.fail++; log.error(`${t} hata: ${e.message}`); }
      await page.waitForTimeout(1800);
    }
  } finally {
    await closeContext(context);
  }
  log.success(`Bitti — ok:${counts.ok} fail:${counts.fail} no_story:${counts.noStory}`);
  return counts;
}

/**
 * Birden fazla profili paralel çalıştırır, hedef listesini eşit dağıtır.
 */
async function runStoryLikeBatch({ category, profiles, targets, batchSize = 4 }) {
  if (!profiles?.length) return { summary: { ok: 0, fail: 0, noStory: 0, total: 0 }, results: [] };
  const chunks = chunkUsernames(targets, profiles.length);
  const summary = { ok: 0, fail: 0, noStory: 0, total: 0 };
  const results = await runBatched(profiles, batchSize, async (profile, idx) => {
    const t = chunks[idx] || [];
    summary.total += t.length;
    const c = await runForProfile({ category, profile, targets: t, threadIndex: idx % batchSize });
    summary.ok += c.ok; summary.fail += c.fail; summary.noStory += c.noStory;
    return { username: profile.username, ...c };
  });
  logger.info(op, `[${category}] Hikaye beğeni botu tamamlandı — ok:${summary.ok} fail:${summary.fail} no_story:${summary.noStory}`);
  return { summary, results };
}

module.exports = { runStoryLikeBatch, runForProfile };

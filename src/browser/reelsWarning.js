// Reels uyarısı kontrolü: bir video yükleyip "Video gönderileri artık Reels videoları
// olarak paylaşılıyor" uyarısının çıkıp çıkmadığını test eder.
// Python: check_single_profile_reels_warning + upload_video_for_reels_check +
// check_and_handle_reels_warning karşılığı.

const fs = require('fs');
const path = require('path');
const { launchProfile, closeContext, readAccountMetaFromProfile } = require('./browserFactory');
const { isSuspended, isLoggedOut } = require('./healthCheck');
const { preflightForCreate, clickIfText } = require('./preflight');
const { writeProblem } = require('../core/problemLog');
const { removeProfile } = require('../core/profileStore');
const { runBatched } = require('../concurrency/pool');
const logger = require('../core/logger');

const op = 'reels-warning';

const WARNING_TEXTS = [
  'Video gönderileri artık Reels videoları olarak paylaşılıyor',
  'Video posts are now shared as Reels',
  'Reels videoları olarak paylaşılıyor',
  'Your video posts are now shared as reels',
];

async function clickNewPostAndUpload(page, videoPath) {
  // Yeni Gönderi SVG'sini bul
  const svg = page.locator('svg[aria-label="Yeni Gönderi"], svg[aria-label="New post"]').first();
  if (await svg.isVisible({ timeout: 4000 }).catch(() => false)) {
    const clickable = svg.locator('xpath=ancestor::*[self::a or @role="button"][1]');
    const target = (await clickable.count()) ? clickable.first() : svg;
    try { await target.click({ timeout: 3000 }); }
    catch (_) { await target.evaluate(el => el.click()); }
  } else {
    // /create/select/ fallback
    await page.goto('https://www.instagram.com/create/select/', { waitUntil: 'domcontentloaded', timeout: 30_000 }).catch(() => {});
  }
  await page.waitForTimeout(2000);
  // "Gönderi" menüsü
  await page.evaluate(() => {
    const els = document.querySelectorAll('span, div');
    for (const e of els) {
      const t = (e.textContent || '').trim();
      if (t === 'Gönderi' || t === 'Post') {
        let cur = e;
        while (cur && cur !== document.body) {
          if (cur.getAttribute && (cur.getAttribute('role') === 'button' || cur.tagName === 'BUTTON' || cur.tagName === 'A')) {
            cur.click(); return true;
          }
          cur = cur.parentNode;
        }
      }
    }
    return false;
  }).catch(() => {});
  await page.waitForTimeout(1800);

  // File input
  const input = page.locator('input[type="file"]').first();
  await input.waitFor({ state: 'attached', timeout: 8000 });
  await input.setInputFiles(videoPath);
}

async function detectWarning(page, timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const found = await page.evaluate((needles) => {
      const els = document.querySelectorAll('h1, h2, h3, span, div');
      for (const e of els) {
        const t = (e.textContent || '').trim();
        if (needles.some(n => t.includes(n))) return t.slice(0, 200);
      }
      return null;
    }, WARNING_TEXTS).catch(() => null);
    if (found) return found;
    await page.waitForTimeout(500);
  }
  return null;
}

async function checkForProfile({ category, profile, videoPath, threadIndex = 0 }) {
  const username = profile.username;
  if (!fs.existsSync(videoPath)) return { status: 'video_missing' };
  const meta = readAccountMetaFromProfile(profile.profile_path) || {};
  const positions = [[0, 0], [480, 0], [960, 0], [1440, 0]];
  const [px, py] = positions[threadIndex % positions.length];
  let context;
  try {
    context = await launchProfile({
      profileDir: profile.profile_path, proxy: meta.proxy,
      viewport: { width: 480, height: 940 }, position: { x: px, y: py },
    });
  } catch (e) {
    logger.error(op, `[${username}] Tarayıcı: ${e.message}`);
    return { status: 'browser_fail', error: e.message };
  }
  const page = context.pages()[0] || (await context.newPage());

  try {
    const pre = await preflightForCreate(page, op, username);
    if (pre === 'suspended') {
      await writeProblem(category, username, 'Suspended (reels uyarısı kontrolü)');
      await closeContext(context);
      await removeProfile(category, username, { deleteFiles: true }).catch(() => {});
      return { status: 'suspended' };
    }
    if (pre === 'logged_out') {
      await writeProblem(category, username, 'Logout (reels uyarısı kontrolü)');
      await closeContext(context);
      return { status: 'logged_out' };
    }

    await clickNewPostAndUpload(page, videoPath);
    await page.waitForTimeout(3000);
    const warningText = await detectWarning(page, 8000);
    if (warningText) {
      logger.warn(op, `[${username}] ⚠️ Uyarı: ${warningText}`);
      // "Tamam" → kapat
      await clickIfText(page, ['Tamam', 'OK']);
      await closeContext(context);
      return { status: 'warning_present', warning: warningText };
    }
    logger.success(op, `[${username}] ✅ Uyarı yok`);
    await closeContext(context);
    return { status: 'no_warning' };
  } catch (e) {
    logger.error(op, `[${username}] Hata: ${e.message}`);
    await closeContext(context);
    return { status: 'error', error: e.message };
  }
}

async function runReelsWarningBatch({ category, profiles, videoPath, batchSize = 4 }) {
  const summary = { total: 0, warning: 0, no_warning: 0, suspended: 0, fail: 0 };
  const results = await runBatched(profiles, batchSize, async (profile, idx) => {
    summary.total++;
    const r = await checkForProfile({ category, profile, videoPath, threadIndex: idx });
    if (r.status === 'warning_present') summary.warning++;
    else if (r.status === 'no_warning') summary.no_warning++;
    else if (r.status === 'suspended') summary.suspended++;
    else summary.fail++;
    return { username: profile.username, ...r };
  });
  logger.info(op, `[${category}] Reels uyarısı: warning:${summary.warning} ok:${summary.no_warning} suspended:${summary.suspended} fail:${summary.fail}`);
  return { summary, results };
}

module.exports = { runReelsWarningBatch, checkForProfile, clickNewPostAndUpload, detectWarning, WARNING_TEXTS };

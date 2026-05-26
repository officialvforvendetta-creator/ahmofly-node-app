// Cookie ile login: Playwright kalıcı profilinde cookie inject edip
// instagram.com'a refresh atar; login ekranına dönmediyse başarılı sayar.
// Python: create_profile_with_cookies + run_cookie_bot + process_single_cookie_account.

const path = require('path');
const fs = require('fs');
const { launchProfile, closeContext, saveAccountMetaToProfile } = require('./browserFactory');
const { isLoggedIn, isLoggedOut, isSuspended } = require('./healthCheck');
const { clickIfText } = require('./preflight');
const { upsertProfile, profileDirFor, removeProfile } = require('../core/profileStore');
const { writeProblem } = require('../core/problemLog');
const { runBatched } = require('../concurrency/pool');
const { pickRandomUA } = require('../core/userAgents');
const logger = require('../core/logger');

const op = 'cookie-login';
const HTTP_ONLY = new Set(['sessionid', 'csrftoken', 'rur', 'mid']);

function parseCookieString(s) {
  // Format: "name1=value1; name2=value2; ..."
  const out = [];
  if (!s) return out;
  for (const pair of String(s).split(/;\s*/)) {
    if (!pair) continue;
    const eq = pair.indexOf('=');
    if (eq <= 0) continue;
    const name = pair.slice(0, eq).trim();
    let value = pair.slice(eq + 1).trim();
    try { value = decodeURIComponent(value); } catch (_) {}
    if (name) out.push({ name, value });
  }
  return out;
}

function parseCookieAccountLine(line) {
  // Python uyumlu format: "username:password:email:password:cookies_string"
  // (Python: line.split(":", 4) → 5 parça, son parça cookies tam string)
  // Alternatif: "username|password|email|cookies_string" (sadeleşmiş, 4 parça)
  if (!line) return null;
  const trimmed = String(line).trim();
  if (!trimmed) return null;
  // Önce | ayracı dene (4 parça)
  if (trimmed.includes('|')) {
    const parts = trimmed.split('|');
    if (parts.length < 4) return { raw: trimmed, error: 'Format: username|password|email|cookies' };
    const [username, password, email, ...rest] = parts;
    return { raw: trimmed, username: username.trim(), password, email: email || '', cookiesStr: rest.join('|') };
  }
  // Python uyumu: maxsplit=4 → 5 parça
  const parts = trimmed.split(/:(.*)/s); // sadece ilk : sonrasını yakala
  // En sağlam: manuel 5'e böl
  const idxs = [];
  for (let i = 0, k = 0; i < trimmed.length && k < 4; i++) {
    if (trimmed[i] === ':') { idxs.push(i); k++; }
  }
  if (idxs.length < 4) return { raw: trimmed, error: 'Format: user:pass:email:pass:cookies (4 adet :)' };
  const username = trimmed.slice(0, idxs[0]).trim();
  const password = trimmed.slice(idxs[0] + 1, idxs[1]);
  const email = trimmed.slice(idxs[1] + 1, idxs[2]).trim();
  // 4. parça = ikinci password (yok say), 5. parça = cookies
  const cookiesStr = trimmed.slice(idxs[3] + 1);
  if (!username || !cookiesStr) return { raw: trimmed, error: 'username veya cookies boş' };
  return { raw: trimmed, username, password, email, cookiesStr };
}

function splitCookieFileContent(text) {
  // Python: virgülle ayırıyor. Biz hem virgülü hem de satır sonunu kabul edelim.
  // Cookies içinde virgül olmadığı için bu güvenli.
  return String(text || '')
    .split(/[\r\n,]+/g)
    .map(s => s.trim())
    .filter(Boolean);
}

async function injectCookies(context, cookiesStr) {
  const items = parseCookieString(cookiesStr).map(({ name, value }) => ({
    name,
    value,
    domain: '.instagram.com',
    path: '/',
    secure: true,
    httpOnly: HTTP_ONLY.has(name),
    sameSite: 'Lax',
  }));
  if (items.length === 0) throw new Error('Geçerli cookie bulunamadı');
  await context.addCookies(items);
  return items.length;
}

async function loginWithCookies({ category, account, threadIndex = 0 }) {
  const username = account.username;
  if (!username || !account.cookiesStr) {
    return { ok: false, reason: 'invalid_line' };
  }
  const profileDir = profileDirFor(category, username);
  // Python: var olan profil klasörünü siliyor — temiz kurulum yapsın diye aynısını yap
  try { if (fs.existsSync(profileDir)) fs.rmSync(profileDir, { recursive: true, force: true }); } catch (_) {}

  const positions = [[0, 0], [480, 0], [960, 0], [1440, 0], [0, 540], [480, 540]];
  const [px, py] = positions[threadIndex % positions.length];

  let context;
  try {
    context = await launchProfile({
      profileDir,
      viewport: { width: 480, height: 540 },
      position: { x: px, y: py },
      userAgent: pickRandomUA(),
    });
  } catch (e) {
    logger.error(op, `[${username}] Tarayıcı başlatılamadı: ${e.message}`);
    return { ok: false, reason: 'browser_launch_failed', error: e.message };
  }
  const page = context.pages()[0] || (await context.newPage());

  try {
    await page.goto('https://www.instagram.com/', { waitUntil: 'domcontentloaded', timeout: 60_000 });
    await page.waitForTimeout(2500);

    const injected = await injectCookies(context, account.cookiesStr);
    logger.info(op, `[${username}] ${injected} cookie inject edildi, refresh`);
    await page.reload({ waitUntil: 'domcontentloaded', timeout: 60_000 });
    await page.waitForTimeout(4000);

    const url = page.url();
    if (await isSuspended(page)) {
      await writeProblem(category, account.raw, 'Cookie login: hesap askıya alınmış');
      await closeContext(context);
      try { await removeProfile(category, username, { deleteFiles: true }); } catch (_) {}
      return { ok: false, reason: 'suspended' };
    }
    if (await isLoggedOut(page)) {
      await writeProblem(category, account.raw, 'Cookie geçersiz / süresi dolmuş');
      await closeContext(context);
      try { fs.rmSync(profileDir, { recursive: true, force: true }); } catch (_) {}
      return { ok: false, reason: 'cookies_invalid' };
    }

    // Consent / "save login" dialog'larını geç
    await clickIfText(page, ['Şimdi değil', 'Not Now', 'Şimdi Değil', 'Tamam']);
    await page.waitForTimeout(1500);

    // Başarı: ya login_in ya da consent sayfası
    if (/\/consent\//i.test(url) || await isLoggedIn(page)) {
      saveAccountMetaToProfile(profileDir, {
        username,
        password: account.password,
        email: account.email,
        proxy: null,
        login_method: 'cookie',
        created_at: new Date().toISOString(),
      });
      await upsertProfile(category, username, { profilePath: profileDir, loginMethod: 'cookie', status: 'active' });
      logger.success(op, `[${username}] ✅ Cookie ile login başarılı`);
      // NOT: Profile Edit Python `instagrapi` köprüsünden çalışır → cookie session export gereksiz.
      await closeContext(context);
      return { ok: true };
    }

    logger.warn(op, `[${username}] ⚠️ Beklenmedik son durum: ${url}`);
    await writeProblem(category, account.raw, `Cookie login beklenmedik son durum: ${url}`);
    await closeContext(context);
    try { fs.rmSync(profileDir, { recursive: true, force: true }); } catch (_) {}
    return { ok: false, reason: 'unexpected_state' };
  } catch (e) {
    logger.error(op, `[${username}] Hata: ${e.message}`);
    try { await writeProblem(category, account.raw, `Cookie login hatası: ${e.message}`); } catch (_) {}
    await closeContext(context);
    try { fs.rmSync(profileDir, { recursive: true, force: true }); } catch (_) {}
    return { ok: false, reason: 'unexpected', error: e.message };
  }
}

async function runCookieBatch({ category, lines, batchSize = 4 }) {
  const accounts = lines.map(parseCookieAccountLine).filter(a => a && a.username && !a.error);
  logger.info(op, `[${category}] ${accounts.length} hesap, paralel: ${batchSize}`);
  const summary = { total: 0, ok: 0, suspended: 0, fail: 0 };
  const results = await runBatched(accounts, batchSize, async (acc, idx) => {
    summary.total++;
    const r = await loginWithCookies({ category, account: acc, threadIndex: idx % 6 });
    if (r.ok) summary.ok++;
    else if (r.reason === 'suspended') summary.suspended++;
    else summary.fail++;
    return { username: acc.username, ...r };
  });
  return { summary, results };
}

module.exports = { runCookieBatch, loginWithCookies, parseCookieAccountLine, parseCookieString, splitCookieFileContent };

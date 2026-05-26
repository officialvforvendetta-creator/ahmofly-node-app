// Python instagram_gui.py: process_single_instagrapi_account + run_instagrapi_process karşılığı.
// Hesap listesi alır; her hesap için tek subprocess çağrısında:
//   1) Python `instagrapi` ile login (username:password:2fa)
//   2) Opsiyonel profil resmi
//   3) Opsiyonel link/bio (bio_links cleanup + external_url + biography)
//   4) Opsiyonel privacy (set_public)
// Başarısızlıkları Sorunlar_<kategori>/sorunluinstagrapi_<kategori>.txt'e yazar.
//
// ⭐ NOT: Cookie/Chrome akışı YOK. instagram-private-api (Node) DEVRE DIŞI.

const { runAction, sessionPathFor, ping } = require('./pythonBridge');
const { parseAccountLine } = require('../core/accountFile');
const { writeInstagrapiProblem } = require('../core/problemLog');
const { profileDirFor, upsertProfile } = require('../core/profileStore');
const { runBatched } = require('../concurrency/pool');
const logger = require('../core/logger');

/**
 * @param {object} opts
 * @param {string} opts.category
 * @param {string[]} opts.accountLines   ham hesap satırları (user:pass:2fa[:proxy...])
 * @param {object}   opts.tasks          { profilePicPath?, link?, bio?, makePublic? }
 * @param {number}   [opts.batchSize=6]
 */
async function runInstagrapiBatch({ category, accountLines, tasks = {}, batchSize = 6 }) {
  const op = 'instagrapi';

  // Python köprüsü hazır mı?
  const p = await ping();
  if (!p.ok) {
    logger.error(op, `Python instagrapi köprüsü kullanılamıyor: ${p.error}`);
    return { summary: { total: 0, ok: 0, fail: 0 }, results: [], error: p.error };
  }
  logger.info(op, `Python köprüsü hazır (${p.python})`);

  const accounts = accountLines.map(parseAccountLine).filter(a => a && a.username);
  logger.info(op, `[${category}] ${accounts.length} hesap, paralel: ${batchSize}`);

  const summary = { total: 0, ok: 0, fail: 0 };

  // Multi-task payload oluştur
  function buildTaskList() {
    const list = [];
    if (tasks.profilePicPath) list.push({ action: 'change_pic', photo_path: tasks.profilePicPath });
    if (tasks.link || tasks.bio) list.push({ action: 'link_and_bio', link: tasks.link || '', bio: tasks.bio || '' });
    if (tasks.makePublic) list.push({ action: 'set_public' });
    return list;
  }
  const taskList = buildTaskList();
  if (taskList.length === 0) {
    logger.warn(op, 'Yapılacak işlem yok (profilePicPath/link/bio/makePublic boş)');
  }

  const results = await runBatched(accounts, batchSize, async (acc, i) => {
    summary.total++;
    const tag = `${i + 1}/${accounts.length}`;
    const username = acc.username;
    const profileDir = profileDirFor(category, username);
    try {
      logger.info(op, `🔄 [${tag}] ${username} işleniyor`);
      const res = await runAction({
        action: 'multi',
        username,
        password: acc.password,
        totpSecret: acc.totpSecret,
        proxy: acc.proxy,
        sessionPath: sessionPathFor(profileDir),
        logPrefix: `[${username}]`,
        extra: { tasks: taskList },
        timeoutMs: 180_000, // pic + link/bio için 3 dk
      });
      if (!res.ok) {
        const errType = res.type ? `[${res.type}] ` : '';
        let msg = `${errType}${res.error || 'login/aksiyon başarısız'}`;
        // IG IP blacklist mesajını kısalt ve açıklayıcı yap
        if (/blacklist|IP address|incorrect.+change your IP/i.test(msg)) {
          msg = `[${res.type || 'BadPassword'}] IG bu IP'yi geçici engelledi (IP blacklist). ` +
                'Çözüm: 1) Hesap dosyasına proxy ekleyin (user:pass:2fa:proxy_host:proxy_port:user:pass), ' +
                '2) ya da 1–4 saat bekleyin. (IG\'nin orijinal mesajı: "change your IP address")';
        } else if (/twofactor/i.test(res.type || '') || /two_factor/i.test(msg)) {
          msg = `[2FA] TOTP secret yanlış veya hesap SMS/email 2FA istiyor: ${res.error || ''}`;
        } else if (/challenge|checkpoint/i.test(msg)) {
          msg = `[Challenge] IG güvenlik doğrulaması istiyor — hesabı tarayıcıdan açıp doğrulayın.`;
        }
        logger.error(op, `❌ [${username}] ${msg}`);
        try { await writeInstagrapiProblem(category, acc.raw); } catch (_) {}
        summary.fail++;
        return { username, ok: false, error: msg };
      }
      const r = res.result || {};
      const okCount = r.ok_count ?? 0;
      const total = r.total ?? taskList.length;
      const source = r.source || '?';
      logger.success(op, `✅ [${username}] Login (${source}) → ${okCount}/${total} aksiyon`);

      // Başarısız sub-task varsa logla
      for (const t of (r.tasks || [])) {
        if (!t.ok) {
          logger.warn(op, `  • [${username}] ${t.action} başarısız: ${t.error || '?'}`);
        }
      }

      await upsertProfile(category, username, {
        profilePath: profileDir, loginMethod: 'instagrapi-py', status: 'active',
      }).catch(() => {});

      summary.ok++;
      return { username, ok: true, source, sub: r.tasks };
    } catch (e) {
      const msg = e.message || String(e);
      logger.error(op, `❌ [${username}] ${msg}`);
      try { await writeInstagrapiProblem(category, acc.raw); } catch (_) {}
      summary.fail++;
      return { username, ok: false, error: msg };
    }
  });

  logger.info(op, `[${category}] Tamamlandı — ok:${summary.ok} fail:${summary.fail}`);
  return { summary, results };
}

/** Sadece bio link'lerini temizle (Python: run_clear_bio_links muadili). */
async function runClearBioLinks({ category, accountLines, batchSize = 6 }) {
  const op = 'instagrapi-clear-links';
  const p = await ping();
  if (!p.ok) {
    logger.error(op, `Python köprüsü yok: ${p.error}`);
    return { summary: { total: 0, ok: 0, fail: 0 }, error: p.error };
  }
  const accounts = accountLines.map(parseAccountLine).filter(a => a && a.username);
  const summary = { total: 0, ok: 0, fail: 0 };

  await runBatched(accounts, batchSize, async (acc, i) => {
    summary.total++;
    const username = acc.username;
    const profileDir = profileDirFor(category, username);
    try {
      logger.info(op, `🧹 [${i + 1}/${accounts.length}] ${username}`);
      const res = await runAction({
        action: 'multi',
        username,
        password: acc.password,
        totpSecret: acc.totpSecret,
        proxy: acc.proxy,
        sessionPath: sessionPathFor(profileDir),
        logPrefix: `[${username}]`,
        extra: { tasks: [{ action: 'clear_bio_links' }] },
        timeoutMs: 90_000,
      });
      if (!res.ok) {
        logger.error(op, `[${username}] ${res.error}`);
        try { await writeInstagrapiProblem(category, acc.raw); } catch (_) {}
        summary.fail++;
        return;
      }
      const sub = (res.result?.tasks || [])[0] || {};
      logger.success(op, `[${username}] Bio link temizleme: ${sub.cleared ? 'ok' : 'kısmi'}`);
      summary.ok++;
    } catch (e) {
      logger.error(op, `[${username}] ${e.message}`);
      try { await writeInstagrapiProblem(category, acc.raw); } catch (_) {}
      summary.fail++;
    }
  });

  logger.info(op, `Tamamlandı — ok:${summary.ok} fail:${summary.fail}`);
  return { summary };
}

module.exports = { runInstagrapiBatch, runClearBioLinks };

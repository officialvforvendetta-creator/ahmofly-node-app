// Toplu bio / name (full name) / username / link değişimi.
// Python instagram_gui.py: bulk_change_bio + update_single_bio + bulk_change_name +
// update_single_name + bulk_change_username + update_single_username +
// rename_chrome_profile + update_profile_index karşılığı.
//
// ⭐ DAVRANIŞ: bio + tam ad + kullanıcı adı → TARAYICIDAN (Playwright) yapılır
//    (Python orijinal: Selenium ile aynı, sadece motor değişiyor).
//    instagrapi köprüsü sadece link+bio + profil resmi için kullanılır (Python da öyle).

const path = require('path');
const fs = require('fs');
const { runAction, sessionPathFor, ping } = require('./pythonBridge');
const { loadProfiles, renameProfile } = require('../core/profileStore');
const { writeInstagrapiProblem } = require('../core/problemLog');
const { runBatched } = require('../concurrency/pool');
const { readAccountMetaFromProfile, saveAccountMetaToProfile } = require('../browser/browserFactory');
const {
  editBioInBrowser,
  editNameAndUsernameInAccountCenter,
} = require('../browser/browserProfileEdit');
const logger = require('../core/logger');

// Python: update_account_info_file karşılığı.
// hesapbilgisi.txt formatı: username:password:2fa[:proxy_host:port:user:pass]
// Sadece ilk kolon (username) güncellenir.
function _updateHesapBilgisi(profileDir, oldUsername, newUsername) {
  try {
    const file = path.join(profileDir, 'hesapbilgisi.txt');
    if (!fs.existsSync(file)) return false;
    const content = fs.readFileSync(file, 'utf8').trim();
    if (!content || !content.includes(':')) return false;
    const parts = content.split(':');
    if (parts.length < 2) return false;
    parts[0] = newUsername;
    fs.writeFileSync(file, parts.join(':'), 'utf8');
    logger.info(op, `[${oldUsername}] hesapbilgisi.txt güncellendi → ${newUsername}`);
    return true;
  } catch (e) {
    logger.warn(op, `[${oldUsername}] hesapbilgisi.txt güncellenemedi: ${e.message}`);
    return false;
  }
}

const op = 'bulk-profile-edit';

function reuseAccountMeta(profileDir) {
  const m = readAccountMetaFromProfile(profileDir) || {};
  return { username: m.username, password: m.password, totpSecret: m.totp_secret, proxy: m.proxy };
}

async function resolveProfile(category, username) {
  const profiles = await loadProfiles(category);
  const entry = profiles[username];
  if (!entry) throw new Error(`Profil bulunamadı: ${username}`);
  const meta = reuseAccountMeta(entry.profile_path);
  if (!meta.username || !meta.password) {
    throw new Error(`Profil meta bilgisi eksik (_account_meta.json yok ya da bozuk): ${username}`);
  }
  return {
    entry,
    meta,
    sessionPath: sessionPathFor(entry.profile_path),
  };
}

function _formatBridgeError(res) {
  const t = res.type ? `[${res.type}] ` : '';
  return `${t}${res.error || 'Bilinmeyen hata'}`;
}

async function _ensurePython() {
  const p = await ping();
  if (!p.ok) {
    throw new Error(p.error || 'Python instagrapi bridge kullanılamıyor');
  }
}

/** @param {{category:string, usernames:string[], newBio:string, batchSize?:number}} args
 *  Python davranışı: 3'lü gruplar halinde, her grup içinde paralel Chrome
 *  (instagram_gui.py: start_bulk_bio_change → 3'lü batch). Biz `batchSize` ile aynı mantık.
 */
async function bulkChangeBio({ category, usernames, newBio, batchSize = 3 }) {
  const text = (newBio || '').trim().slice(0, 150);
  logger.info(op, `[${category}] Bio değişimi (tarayıcı): ${usernames.length} profil, paralel:${batchSize}, bio:"${text.slice(0, 40)}..."`);
  const summary = { total: usernames.length, ok: 0, fail: 0 };
  await runBatched(usernames, batchSize, async (username) => {
    try {
      const profiles = await loadProfiles(category);
      const entry = profiles[username];
      if (!entry) throw new Error(`Profil yok: ${username}`);
      const meta = reuseAccountMeta(entry.profile_path);
      const res = await editBioInBrowser({
        category,
        username,
        profileDir: entry.profile_path,
        newBio: text,
        proxy: meta.proxy ? _proxyToPlaywright(meta.proxy) : null,
        op,
      });
      if (!res.ok) throw new Error(res.error || 'Bio güncellenemedi');
      logger.success(op, `[${username}] ✅ Bio güncellendi`);
      summary.ok++;
    } catch (e) {
      logger.error(op, `[${username}] ❌ ${e.message}`);
      summary.fail++;
      try { await writeInstagrapiProblem(category, `${username} - bio: ${e.message}`); } catch (_) {}
    }
  });
  return summary;
}

/** Eski bulk:fullName IPC — Account Center akışına yönlendirilir. */
async function bulkChangeFullName({ category, usernames, newFullName, batchSize = 3 }) {
  const converted = usernames.map(from => ({
    from,
    newName: (newFullName || '').trim(),
    newUsername: '',
  }));
  return bulkChangeNameAndUsername({ category, mapping: converted, batchSize });
}

// Python: hesapbilgisi.txt'deki "ip:port:user:pass" formatı.
// _account_meta.json'da proxy alanı yapısı: { server, host, port, username, password } veya null.
function _proxyToPlaywright(proxy) {
  if (!proxy) return null;
  if (typeof proxy === 'string') {
    // "host:port[:user:pass]"
    const parts = proxy.split(':').map(s => s.trim()).filter(Boolean);
    if (parts.length < 2) return null;
    const out = { server: `http://${parts[0]}:${parts[1]}` };
    if (parts[2]) out.username = parts[2];
    if (parts[3]) out.password = parts[3];
    return out;
  }
  if (typeof proxy === 'object') {
    if (proxy.server) return proxy;
    if (proxy.host && proxy.port) {
      const out = { server: `http://${proxy.host}:${proxy.port}` };
      if (proxy.username) out.username = proxy.username;
      if (proxy.password) out.password = proxy.password;
      return out;
    }
  }
  return null;
}

// IG username kuralı: 3-30 karakter, [a-z0-9._], boşluk yok, ardışık nokta yok
function _isValidIgUsername(name) {
  if (!name || typeof name !== 'string') return false;
  if (!/^[a-z0-9._]{3,30}$/i.test(name)) return false;
  if (/\.{2,}/.test(name)) return false;
  if (name.startsWith('.') || name.endsWith('.')) return false;
  return true;
}

/**
 * Username değişimi. mapping: [{ from: 'eski', to: 'yeni' }, ...]
 * Python instagram_gui.py: bulk_change_username + update_single_username +
 * rename_chrome_profile_after_close + update_profile_index + update_account_info_file
 * akışıyla birebir aynı sonuç:
 *  1) IG API'den username değiştir (Python instagrapi köprüsü ile)
 *  2) profiles_index_<kategori>.json'da eski entry → yeni isimle yer değiştir
 *  3) profile_<eski> klasörü → profile_<yeni> rename
 *  4) _account_meta.json içindeki username alanı güncellensin (yeni proxy/2fa korunur)
 *  5) Geriye dönük uyumluluk: hesapbilgisi.txt varsa onun da username kolonu güncellensin
 *
 * NOT: Profil klasörü adı zarar görmez — Chrome user-data-dir intact rename'lenir.
 */
/** Eski bulk:username IPC — Account Center akışına yönlendirilir (AJAX API kullanılmaz). */
async function bulkChangeUsername({ category, mapping, batchSize = 3 }) {
  const converted = mapping.map(m => ({
    from: m.from,
    newName: '',
    newUsername: (m.to || '').trim(),
  }));
  return bulkChangeNameAndUsername({ category, mapping: converted, batchSize });
}

/**
 * Bio + link birlikte. profileEdit.js'in karşılığı ama Python tarafında yapılır.
 * @param {{category:string, usernames:string[], link?:string, bio?:string, batchSize?:number}} args
 */
async function bulkApplyLinkAndBio({ category, usernames, link = '', bio = '', batchSize = 5 }) {
  await _ensurePython();
  logger.info(op, `[${category}] Link+bio: ${usernames.length} profil, paralel:${batchSize}, link:"${link.slice(0, 50)}", bio:"${(bio || '').slice(0, 40)}..."`);
  const summary = { total: 0, ok: 0, fail: 0 };
  await runBatched(usernames, batchSize, async (username) => {
    summary.total++;
    try {
      const { meta, sessionPath } = await resolveProfile(category, username);
      const res = await runAction({
        action: 'link_and_bio',
        username: meta.username,
        password: meta.password,
        totpSecret: meta.totpSecret,
        proxy: meta.proxy,
        sessionPath,
        extra: { link, bio },
        timeoutMs: 120_000,
      });
      if (!res.ok) throw new Error(_formatBridgeError(res));
      const r = res.result || {};
      logger.success(op, `[${username}] ✅ Link+bio güncellendi (link:${r.link_set}, bio:${r.bio_set}, kaynak:${r.source})`);
      summary.ok++;
    } catch (e) {
      logger.error(op, `[${username}] ❌ ${e.message}`);
      summary.fail++;
      try { await writeInstagrapiProblem(category, `${username} - link+bio: ${e.message}`); } catch (_) {}
    }
  });
  return summary;
}

/** Profil resmi (Python tarafında — chrome açmıyor) */
async function bulkChangeProfilePic({ category, usernames, photoPath, batchSize = 4 }) {
  await _ensurePython();
  logger.info(op, `[${category}] Profil resmi: ${usernames.length}, paralel:${batchSize}, foto:${path.basename(photoPath || '')}`);
  const summary = { total: 0, ok: 0, fail: 0 };
  await runBatched(usernames, batchSize, async (username) => {
    summary.total++;
    try {
      const { meta, sessionPath } = await resolveProfile(category, username);
      const res = await runAction({
        action: 'change_pic',
        username: meta.username,
        password: meta.password,
        totpSecret: meta.totpSecret,
        proxy: meta.proxy,
        sessionPath,
        extra: { photo_path: photoPath },
        timeoutMs: 120_000,
      });
      if (!res.ok) throw new Error(_formatBridgeError(res));
      logger.success(op, `[${username}] ✅ Profil resmi güncellendi`);
      summary.ok++;
    } catch (e) {
      logger.error(op, `[${username}] ❌ ${e.message}`);
      summary.fail++;
      try { await writeInstagrapiProblem(category, `${username} - pic: ${e.message}`); } catch (_) {}
    }
  });
  return summary;
}

/**
 * Tek seferde Ad + Username — Account Center modal akışı (kullanıcı isteği).
 * mapping: [{ from, newName, newUsername }, ...]
 *  - newName eksik/boş ise sadece username değişir
 *  - newUsername eksik/boş ise sadece ad değişir
 *  - "Bu kullanıcı adı alınamıyor" tespit edilirse username atlanır,
 *    ad zaten değişmişse o korunur, profil rename YAPILMAZ.
 */
async function bulkChangeNameAndUsername({ category, mapping, batchSize = 3 }) {
  // Username validasyonu — sadece newUsername verilen satırlar için
  const valid = [];
  const invalid = [];
  const seen = new Set();
  for (const m of mapping) {
    const from = m.from;
    const newName = (m.newName || '').trim();
    const newUsername = (m.newUsername || '').trim();
    if (!newName && !newUsername) {
      invalid.push({ ...m, reason: 'Hem ad hem username boş' });
      continue;
    }
    if (newUsername && !_isValidIgUsername(newUsername)) {
      invalid.push({ ...m, reason: `Geçersiz IG username: "${newUsername}"` });
      continue;
    }
    if (newUsername) {
      const k = newUsername.toLowerCase();
      if (seen.has(k)) {
        invalid.push({ ...m, reason: `Tekrar eden username: "${newUsername}"` });
        continue;
      }
      seen.add(k);
    }
    valid.push({ from, newName, newUsername });
  }
  if (invalid.length) {
    for (const it of invalid) {
      logger.error(op, `[${it.from}] ❌ ${it.reason}`);
      try { await writeInstagrapiProblem(category, `${it.from} - ad+username: ${it.reason}`); } catch (_) {}
    }
  }
  logger.info(op, `[${category}] Ad+Username (Account Center): ${valid.length} profil (atlanan:${invalid.length}), paralel:${batchSize}`);
  const summary = {
    total: mapping.length,
    ok: 0,
    fail: invalid.length,
    nameOnly: 0,
    usernameOnly: 0,
    both: 0,
    usernameUnavailable: 0,
  };

  await runBatched(valid, batchSize, async ({ from, newName, newUsername }) => {
    try {
      const profiles = await loadProfiles(category);
      const oldEntry = profiles[from];
      if (!oldEntry) throw new Error(`Profil yok: ${from}`);
      const oldMeta = reuseAccountMeta(oldEntry.profile_path);

      const res = await editNameAndUsernameInAccountCenter({
        category,
        username: from,
        profileDir: oldEntry.profile_path,
        newName: newName || null,
        newUsername: newUsername || null,
        proxy: oldMeta.proxy ? _proxyToPlaywright(oldMeta.proxy) : null,
        op,
      });

      if (res.usernameUnavailable) {
        summary.usernameUnavailable++;
        logger.warn(op, `[${from}] ⚠️ "Bu kullanıcı adı alınamıyor" — username atlandı`);
        try {
          await writeInstagrapiProblem(category, `${from} - username "${newUsername}": kullanıcı adı alınamıyor`);
        } catch (_) {}
      }

      // Username başarılı → profil rename + meta + hesapbilgisi
      if (res.usernameChanged && newUsername) {
        await new Promise(r => setTimeout(r, 1500));
        await renameProfile(category, from, newUsername);
        const newEntry = (await loadProfiles(category))[newUsername];
        if (newEntry) {
          saveAccountMetaToProfile(newEntry.profile_path, {
            username: newUsername,
            password: oldMeta.password || '',
            totp_secret: oldMeta.totpSecret || '',
            proxy: oldMeta.proxy || null,
            renamed_from: from,
            updated_at: new Date().toISOString(),
          });
          _updateHesapBilgisi(newEntry.profile_path, from, newUsername);
        }
      }

      // Sonuç logla
      if (res.nameChanged && res.usernameChanged) {
        summary.both++;
        summary.ok++;
        logger.success(op, `[${from}] ✅ Ad ve username güncellendi → "${newName}" / "${newUsername}"`);
      } else if (res.nameChanged) {
        summary.nameOnly++;
        if (!newUsername || res.usernameUnavailable) summary.ok++;
        else summary.fail++;
        logger.success(op, `[${from}] ✅ Sadece ad güncellendi → "${newName}"`);
      } else if (res.usernameChanged) {
        summary.usernameOnly++;
        summary.ok++;
        logger.success(op, `[${from}] ✅ Sadece username güncellendi → "${newUsername}"`);
      } else {
        summary.fail++;
        const reason = res.error || 'hiçbir alan güncellenemedi';
        logger.error(op, `[${from}] ❌ ${reason}`);
        try { await writeInstagrapiProblem(category, `${from} - ad+username: ${reason}`); } catch (_) {}
      }
    } catch (e) {
      summary.fail++;
      logger.error(op, `[${from}] ❌ ${e.message}`);
      try { await writeInstagrapiProblem(category, `${from} - ad+username: ${e.message}`); } catch (_) {}
    }
  });
  return summary;
}

module.exports = {
  bulkChangeBio,
  bulkChangeFullName,
  bulkChangeUsername,
  bulkChangeNameAndUsername,
  bulkApplyLinkAndBio,
  bulkChangeProfilePic,
};

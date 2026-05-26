// Python sürümünden gelen eski profillere _account_meta.json oluşturucu.
//
// Bağlam:
//   Node sürümünde profile_<username>/_account_meta.json içinde
//   { username, password, totp_secret, proxy } tutuyoruz. Bulk bio/name/username
//   ve scheduler bu meta'ya bağımlı. Python sürümünden gelen eski profillerde
//   bu dosya yok — bu modül onları rebuild eder.
//
// Kaynaklar (öncelik sırasıyla):
//   1) Profil klasörü altında "hesapbilgisi.txt" (Python tarafının yazdığı dosya)
//      Format: username:password[:2fa[:ip:port:user:pass]]
//   2) Kullanıcı tarafından sağlanan hesap dosyası (hesaplar.txt benzeri)
//      Format: username:password:2fa[:ip:port:user:pass]
//   3) Hiçbiri yoksa: profil atlanır (raporda missing).

const fs = require('fs');
const path = require('path');
const { parseAccountLine } = require('./accountFile');
const { loadProfiles } = require('./profileStore');
const { saveAccountMetaToProfile, readAccountMetaFromProfile } = require('../browser/browserFactory');
const logger = require('./logger');

const op = 'migrate';

function readHesapBilgisi(profilePath) {
  const file = path.join(profilePath, 'hesapbilgisi.txt');
  if (!fs.existsSync(file)) return null;
  try {
    const line = fs.readFileSync(file, 'utf8').trim();
    if (!line) return null;
    return parseAccountLine(line);
  } catch (_) { return null; }
}

async function migrateCategoryMetadata(category, optionalAccountsFile) {
  const profiles = await loadProfiles(category);
  const report = { total: 0, already: 0, fromHesap: 0, fromAccounts: 0, missing: 0, details: [] };

  // Opsiyonel account dosyasından map oluştur
  const accMap = new Map();
  if (optionalAccountsFile && fs.existsSync(optionalAccountsFile)) {
    try {
      const lines = fs.readFileSync(optionalAccountsFile, 'utf8').split(/\r?\n/);
      for (const l of lines) {
        const p = parseAccountLine(l);
        if (p && p.username && p.password) accMap.set(p.username.toLowerCase(), p);
      }
      logger.info(op, `Hesap dosyasından ${accMap.size} kayıt yüklendi`);
    } catch (e) {
      logger.warn(op, `Hesap dosyası okunamadı: ${e.message}`);
    }
  }

  for (const [username, entry] of Object.entries(profiles)) {
    report.total++;
    const dir = entry.profile_path;
    if (!dir || !fs.existsSync(dir)) {
      report.missing++;
      report.details.push({ username, status: 'profile_dir_missing' });
      continue;
    }
    const existing = readAccountMetaFromProfile(dir);
    if (existing && existing.username && existing.password) {
      report.already++;
      report.details.push({ username, status: 'already' });
      continue;
    }

    // 1) hesapbilgisi.txt dene
    let parsed = readHesapBilgisi(dir);
    let source = parsed ? 'hesapbilgisi.txt' : null;

    // 2) account dosyası fallback
    if (!parsed) {
      const m = accMap.get(username.toLowerCase());
      if (m) { parsed = m; source = 'accounts_file'; }
    }

    if (!parsed || !parsed.username || !parsed.password) {
      report.missing++;
      report.details.push({ username, status: 'no_credentials' });
      logger.warn(op, `[${username}] kimlik bilgisi bulunamadı`);
      continue;
    }

    saveAccountMetaToProfile(dir, {
      username: parsed.username,
      password: parsed.password,
      totp_secret: parsed.totpSecret || '',
      proxy: parsed.proxy || null,
      migrated_at: new Date().toISOString(),
      source,
    });
    if (source === 'hesapbilgisi.txt') report.fromHesap++;
    else report.fromAccounts++;
    report.details.push({ username, status: 'written', source });
    logger.success(op, `[${username}] _account_meta.json yazıldı (kaynak: ${source})`);
  }

  logger.info(op, `[${category}] Bitti — total:${report.total} already:${report.already} hesap.txt:${report.fromHesap} accounts:${report.fromAccounts} missing:${report.missing}`);
  return report;
}

module.exports = { migrateCategoryMetadata, readHesapBilgisi };

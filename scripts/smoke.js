// Hızlı smoke test: tüm modülleri require eder, basit fonksiyonları çağırır.
// Electron'a ihtiyaç duymaz — saf Node ile koşar.

const path = require('path');

function safeRequire(rel) {
  const p = path.join(__dirname, '..', 'src', rel);
  try {
    require(p);
    console.log('OK  require', rel);
  } catch (e) {
    console.error('ERR require', rel, '-', e.message);
    process.exitCode = 1;
  }
}

const mods = [
  'core/paths.js',
  'core/jsonLock.js',
  'core/logger.js',
  'core/categoryStore.js',
  'core/profileStore.js',
  'core/accountFile.js',
  'core/totp.js',
  'core/problemLog.js',
  'core/videoPositions.js',
  'core/userAgents.js',
  'core/settings.js',
  'browser/browserFactory.js',
  'browser/healthCheck.js',
  'browser/login.js',
  'browser/createProfile.js',
  'browser/openProfile.js',
  'browser/preflight.js',
  'browser/videoUpload.js',
  'browser/profilePic.js',
  'concurrency/pool.js',
  'instagrapi/client.js',
  'instagrapi/profileEdit.js',
  'instagrapi/runner.js',
  'instagrapi/bulkProfileEdit.js',
  'instagrapi/pythonBridge.js',
  'browser/cookieLogin.js',
  'browser/storyLike.js',
  'browser/reelsWarning.js',
  'scheduler/store.js',
  'scheduler/engine.js',
  'core/migrate.js',
];
for (const m of mods) safeRequire(m);

(async () => {
  const { APP_BASE_DIR } = require('../src/core/paths');
  console.log('APP_BASE_DIR =', APP_BASE_DIR);

  const { loadCategories } = require('../src/core/categoryStore');
  const cats = await loadCategories();
  console.log('Kategoriler:', Object.keys(cats));

  const { loadProfiles, scanProfileDirectories } = require('../src/core/profileStore');
  for (const cat of Object.keys(cats)) {
    const profiles = await loadProfiles(cat);
    console.log(`  [${cat}] index: ${Object.keys(profiles).length} profil`);
    const found = await scanProfileDirectories(cat);
    console.log(`  [${cat}] diskte: ${Object.keys(found).length} klasör`);
  }

  const { parseAccountLine, readAccountsFile } = require('../src/core/accountFile');
  const sample = parseAccountLine('alice:pw:JBSWY3DPEHPK3PXP');
  console.log('Parse örnek:', sample);
  const proxied = parseAccountLine('bob:pw2:JBSWY3DPEHPK3PXP:1.2.3.4:8080:u:p');
  console.log('Parse (proxy):', proxied);

  const { generateLocal, get2faCode } = require('../src/core/totp');
  console.log('TOTP yerel JBSWY3DPEHPK3PXP =>', generateLocal('JBSWY3DPEHPK3PXP'));

  const accFile = path.join(APP_BASE_DIR, 'hesaplar.txt');
  try {
    const accounts = await readAccountsFile(accFile);
    console.log(`hesaplar.txt: ${accounts.length} geçerli satır`);
  } catch (e) {
    console.log('hesaplar.txt okunamadı:', e.message);
  }

  console.log('SMOKE OK');
})().catch(e => { console.error('SMOKE FAIL', e); process.exit(1); });

// Playwright Chromium'un proje altındaki sabit `pw-browsers/` klasörüne
// kurulu olduğundan emin olur. Cursor / sandbox temp klasörünü kullanmaz.
// Her `npm start` öncesi prestart hook'u ile koşar.

const path = require('path');
const fs = require('fs');
const { execSync, spawnSync } = require('child_process');

const PW_DIR = path.resolve(__dirname, '..', 'pw-browsers');
process.env.PLAYWRIGHT_BROWSERS_PATH = PW_DIR;
fs.mkdirSync(PW_DIR, { recursive: true });

function chromiumExe() {
  if (!fs.existsSync(PW_DIR)) return null;
  const dirs = fs.readdirSync(PW_DIR).filter((n) => n.startsWith('chromium-'));
  for (const d of dirs) {
    const candidates = [
      path.join(PW_DIR, d, 'chrome-win64', 'chrome.exe'),
      path.join(PW_DIR, d, 'chrome-win', 'chrome.exe'),
      path.join(PW_DIR, d, 'chrome-linux', 'chrome'),
      path.join(PW_DIR, d, 'chrome-mac', 'Chromium.app', 'Contents', 'MacOS', 'Chromium'),
    ];
    for (const c of candidates) if (fs.existsSync(c)) return c;
  }
  return null;
}

const exe = chromiumExe();
if (exe) {
  console.log('[ensure-pw] Chromium hazir:', exe);
  process.exit(0);
}

console.log('[ensure-pw] Chromium yok, kuruluyor →', PW_DIR);
console.log('[ensure-pw] PLAYWRIGHT_BROWSERS_PATH =', PW_DIR);

let installed = false;

// 1) Doğrudan node_modules/.bin/playwright(.cmd) — en güvenilir
const isWin = process.platform === 'win32';
const localBin = path.resolve(
  __dirname, '..', 'node_modules', '.bin', isWin ? 'playwright.cmd' : 'playwright'
);
if (fs.existsSync(localBin)) {
  console.log('[ensure-pw] using local:', localBin);
  try {
    const r = spawnSync(localBin, ['install', 'chromium'], {
      stdio: 'inherit', env: process.env, shell: false,
    });
    if (r.status === 0) installed = true;
    else console.warn('[ensure-pw] local bin exit code:', r.status);
  } catch (e) {
    console.warn('[ensure-pw] local bin hata:', e.message);
  }
}

// 2) Playwright-core install script'ini doğrudan node ile
if (!installed) {
  try {
    const corePkg = require.resolve('playwright-core/package.json');
    const coreDir = path.dirname(corePkg);
    // playwright (üst paket) install script'i — install_browsers.js
    const installScript = path.resolve(__dirname, '..', 'node_modules', 'playwright', 'lib', 'cli', 'program.js');
    if (fs.existsSync(installScript)) {
      console.log('[ensure-pw] program.js bulundu');
      const r = spawnSync(process.execPath, [installScript, 'install', 'chromium'], {
        stdio: 'inherit', env: process.env, shell: false,
      });
      if (r.status === 0) installed = true;
    } else {
      console.log('[ensure-pw] program.js yok, alternatif denenecek');
    }
  } catch (e) {
    console.warn('[ensure-pw] core dosya bulunamadı:', e.message);
  }
}

// 3) npx (shell: true ile)
if (!installed) {
  console.log('[ensure-pw] son çare: npx playwright install chromium');
  try {
    const r = spawnSync('npx playwright install chromium', {
      stdio: 'inherit', env: process.env, shell: true,
    });
    if (r.status === 0) installed = true;
  } catch (e) {
    console.warn('[ensure-pw] npx hata:', e.message);
  }
}

const final = chromiumExe();
if (final) {
  console.log('[ensure-pw] ✓ Chromium kuruldu:', final);
  process.exit(0);
}
console.error('[ensure-pw] ✗ Chromium kurulumu başarısız. Manuel deneyin:');
console.error(`   set PLAYWRIGHT_BROWSERS_PATH=${PW_DIR}`);
console.error('   npx playwright install chromium');
process.exit(1);

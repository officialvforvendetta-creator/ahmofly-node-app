// Playwright ile kalıcı Chrome profili açıcı.
// instagram_gui.py'deki Chrome options + prefs + stealth_js ile birebir uyumlu.
//
// Python sürümünden ezberlenmesi gereken kararlar:
//   - viewport sabit 480x540 (login + günlük op için). Video upload gibi farklı op'lar override eder.
//   - window-position'lar Python'da hep aynı tile dizisi.
//   - Tüm "--disable-*" flag'leri Python'da var.
//   - "excludeSwitches: enable-automation/enable-logging" → ignoreDefaultArgs.
//   - prefs: notifications/geolocation/mic/camera/password-manager hep block (sound mute).
//   - stealth_js: navigator.webdriver=undefined + chrome runtime + plugins + languages
//     + HTMLMediaElement.muted/volume zorla (Python orijinal kopyası).

const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const { ensureDir } = require('../core/paths');
const { getOrCreateUserAgent } = require('../core/userAgents');

const DEFAULT_VIEWPORT = { width: 480, height: 540 };

// Python: stealth_js — birebir port
const STEALTH_INIT_SCRIPT = `
(() => {
  try {
    Object.defineProperty(navigator, 'webdriver', { get: () => undefined });
  } catch (e) {}
  try {
    Object.defineProperty(HTMLMediaElement.prototype, 'muted', {
      get: function() { return true; },
      set: function() {},
    });
    Object.defineProperty(HTMLMediaElement.prototype, 'volume', {
      get: function() { return 0; },
      set: function() {},
    });
  } catch (e) {}
  try {
    window.AudioContext = undefined;
    window.webkitAudioContext = undefined;
  } catch (e) {}
  try {
    window.navigator.chrome = { runtime: {} };
  } catch (e) {}
  try {
    const originalQuery = window.navigator.permissions && window.navigator.permissions.query;
    if (originalQuery) {
      window.navigator.permissions.query = (p) =>
        p && p.name === 'notifications'
          ? Promise.resolve({ state: Notification.permission })
          : originalQuery.call(window.navigator.permissions, p);
    }
  } catch (e) {}
  try {
    Object.defineProperty(navigator, 'plugins', { get: () => [1, 2, 3, 4, 5] });
  } catch (e) {}
  try {
    Object.defineProperty(navigator, 'languages', { get: () => ['tr-TR', 'tr', 'en-US', 'en'] });
  } catch (e) {}
})();
`;

function buildArgs({ position, viewport, windowSize, extraArgs = [] }) {
  // windowSize > viewport. (Python'da --window-size = Chrome window outer size.)
  const ws = windowSize || viewport || null;
  const args = [];
  if (ws && ws.width && ws.height) {
    args.push(`--window-size=${ws.width},${ws.height}`);
  }
  if (position && Number.isFinite(position.x) && Number.isFinite(position.y)) {
    args.push(`--window-position=${Math.round(position.x)},${Math.round(position.y)}`);
  }
  // Python liste:
  args.push(
    '--no-sandbox',
    '--disable-dev-shm-usage',
    '--disable-gpu',
    '--remote-debugging-port=0',
    '--disable-blink-features=AutomationControlled',
    '--disable-web-security',
    '--disable-features=IsolateOrigins,site-per-process,VizDisplayCompositor,AudioServiceOutOfProcess,AudioServiceSandbox',
    '--disable-notifications',
    '--disable-popup-blocking',
    '--disable-extensions',
    '--mute-audio',
    '--autoplay-policy=document-user-activation-required',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-background-timer-throttling',
    '--disable-renderer-backgrounding',
    '--disable-backgrounding-occluded-windows',
    '--disable-features=Translate',
  );
  return args.concat(extraArgs);
}

/**
 * @param {object} opts
 * @param {string} opts.profileDir   Profil klasörü (yoksa oluşturulur)
 * @param {{server,username?,password?}} [opts.proxy]
 * @param {string} [opts.userAgent]  Verilmezse profilden okunur/üretilir.
 * @param {number} [opts.uaRetry=0]  Retry'de farklı UA seçer.
 * @param {{x:number,y:number}} [opts.position]
 * @param {{width:number,height:number}} [opts.viewport]
 * @param {boolean} [opts.headless=false]
 * @param {string} [opts.locale='tr-TR']
 * @param {string[]} [opts.extraArgs]
 * @returns {Promise<import('playwright').BrowserContext>}
 */
async function launchProfile(opts) {
  const {
    profileDir,
    proxy,
    uaRetry = 0,
    position,
    viewport = DEFAULT_VIEWPORT,
    windowSize, // Verilirse Chrome --window-size'a geçilir; viewport ile farklı olabilir
    useNativeViewport = false, // true → Playwright viewport emülasyonu YOK; gerçek Chrome window size kullanılır (Python davranışı)
    headless = false,
    locale = 'tr-TR',
    extraArgs = [],
  } = opts;

  ensureDir(profileDir);
  const userAgent = opts.userAgent || getOrCreateUserAgent(profileDir, { retry: uaRetry });

  // Python: argv ile --window-size verir, sayfa içerik = window outer - chrome UI.
  // Playwright: viewport verilirse SAYFA İÇERİĞİNİ o boyuta zorlar (Python ile uyumsuz).
  //   → useNativeViewport=true ise viewport: null kullan; --window-size argümanı window'u boyutlandırır.
  const effectiveViewport = useNativeViewport ? null : viewport;
  const effectiveWindowSize = windowSize || viewport;

  const args = buildArgs({ position, windowSize: effectiveWindowSize, extraArgs });

  const launchOptions = {
    headless,
    viewport: effectiveViewport,
    userAgent,
    locale,
    timezoneId: 'Europe/Istanbul',
    args,
    // Python: excludeSwitches: ["enable-automation", "enable-logging"]
    ignoreDefaultArgs: ['--enable-automation', '--enable-logging'],
    // Python prefs içindeki bildirim/geo/mic engelleme — Playwright permission API'siyle.
    permissions: [],
    // Cache klasöründe sorun olmasın
    bypassCSP: false,
    // Bot detection bayraklarını gizle
    chromiumSandbox: false,
  };
  if (proxy && proxy.server) {
    launchOptions.proxy = {
      server: proxy.server,
      username: proxy.username,
      password: proxy.password,
    };
  }

  const context = await chromium.launchPersistentContext(profileDir, launchOptions);

  // Tüm origin'ler için bildirim/geolocation/microphone/camera reddet
  try {
    await context.clearPermissions();
  } catch (_) {}

  // Python stealth_js (her sayfaya init'te enjekte)
  await context.addInitScript(STEALTH_INIT_SCRIPT);

  return context;
}

async function closeContext(context) {
  if (!context) return;
  try { await context.close(); } catch (_) {}
}

function saveAccountMetaToProfile(profileDir, meta) {
  try {
    ensureDir(profileDir);
    const file = path.join(profileDir, '_account_meta.json');
    fs.writeFileSync(file, JSON.stringify(meta, null, 2), 'utf8');
  } catch (_) {}
}

function readAccountMetaFromProfile(profileDir) {
  try {
    const file = path.join(profileDir, '_account_meta.json');
    if (!fs.existsSync(file)) return null;
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (_) { return null; }
}

module.exports = {
  launchProfile,
  closeContext,
  saveAccountMetaToProfile,
  readAccountMetaFromProfile,
  DEFAULT_VIEWPORT,
  STEALTH_INIT_SCRIPT,
};

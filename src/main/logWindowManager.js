// Operation_type başına ayrı BrowserWindow yönetir.
// Python instagram_gui.py: create_log_window + log_to_window + log_window_settings_*.json
// muadili (Tkinter Toplevel yerine Electron BrowserWindow).

const path = require('path');
const { BrowserWindow } = require('electron');
const logger = require('../core/logger');
const { loadLogSettings, saveLogSettings } = require('../core/settings');

const windows = new Map(); // operation -> BrowserWindow

const OPERATION_TITLES = {
  'account-create': 'Hesap Oluşturma',
  'open-profile': 'Profil Açma',
  'video_share': 'Video Paylaşımı',
  'profile_pic': 'Profil Resmi',
  'instagrapi': 'Instagrapi',
  'instagrapi-clear-links': 'Bio Link Temizleme',
  'bulk-profile-edit': 'Toplu Profil Düzenleme',
  'cookie-login': 'Cookie ile Login',
  'story-like': 'Story Like Botu',
  'reels-warning': 'Reels Uyarısı',
  'scheduler': 'Planlayıcı',
  'migrate': 'Migrasyon',
  'login': 'Login',
};

function htmlPage(title) {
  // Inline CSP + script; renderer.js olmadan tek dosyada çalışsın diye gömme.
  return `<!DOCTYPE html><html lang="tr"><head>
<meta charset="UTF-8" />
<meta http-equiv="Content-Security-Policy" content="default-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline';">
<title>📜 ${title}</title>
<style>
  html,body { margin:0; padding:0; height:100%; background:#0f111a; color:#d8dee9;
    font-family:'Consolas','Cascadia Mono',monospace; font-size:12px; }
  .bar { display:flex; align-items:center; gap:8px; padding:6px 10px;
    background:#1a1d29; border-bottom:1px solid #2d3142; font-size:12px;}
  .bar .title { font-weight:600; color:#9aa0a6; }
  .bar .spacer { flex:1; }
  button { background:#2d3142; color:#d8dee9; border:1px solid #404557;
    border-radius:3px; padding:3px 8px; cursor:pointer; font-family:inherit; font-size:11px; }
  button:hover { background:#404557; }
  .log { height:calc(100vh - 32px); overflow:auto; padding:6px 10px; }
  .row { white-space:pre-wrap; word-break:break-word; }
  .l-error { color:#ff6b6b; }
  .l-warn { color:#ffcc66; }
  .l-success { color:#6bff8c; }
  .l-info { color:#d8dee9; }
</style>
</head><body>
<div class="bar">
  <span class="title">📜 ${title}</span>
  <span class="spacer"></span>
  <label><input type="checkbox" id="autoScroll" checked /> auto-scroll</label>
  <button id="pauseBtn">⏸ Duraklat</button>
  <button id="clearBtn">🧹 Temizle</button>
</div>
<div id="log" class="log"></div>
<script>
  const { ipcRenderer } = require('electron');
  const log = document.getElementById('log');
  const auto = document.getElementById('autoScroll');
  const pause = document.getElementById('pauseBtn');
  const clear = document.getElementById('clearBtn');
  let paused = false;
  pause.addEventListener('click', () => {
    paused = !paused;
    pause.textContent = paused ? '▶ Devam' : '⏸ Duraklat';
  });
  clear.addEventListener('click', () => { log.innerHTML = ''; });
  ipcRenderer.on('log:row', (_e, { level, message, timestamp }) => {
    if (paused) return;
    const div = document.createElement('div');
    div.className = 'row l-' + (level || 'info');
    const t = new Date(timestamp || Date.now()).toLocaleTimeString();
    div.textContent = '[' + t + '] ' + message;
    log.appendChild(div);
    while (log.childNodes.length > 5000) log.removeChild(log.firstChild);
    if (auto.checked) log.scrollTop = log.scrollHeight;
  });
</script>
</body></html>`;
}

async function openLogWindow(operation) {
  if (!operation) return null;
  if (windows.has(operation)) {
    const w = windows.get(operation);
    if (w && !w.isDestroyed()) { w.show(); w.focus(); return w; }
    windows.delete(operation);
  }
  const title = OPERATION_TITLES[operation] || operation;
  const settings = await loadLogSettings(operation);
  const win = new BrowserWindow({
    width: settings.width || 800,
    height: settings.height || 600,
    x: settings.x,
    y: settings.y,
    title: `📜 ${title}`,
    backgroundColor: '#0f111a',
    webPreferences: {
      nodeIntegration: true,
      contextIsolation: false,
    },
  });
  // about:blank yerine inline HTML yükle (paketleme dostu)
  await win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(htmlPage(title)));
  windows.set(operation, win);

  // Bu operation için logger event'lerini dinle
  const handler = (entry) => {
    if (win.isDestroyed()) return;
    try { win.webContents.send('log:row', entry); } catch (_) {}
  };
  logger.on(`log:${operation}`, handler);

  // Boyut/konum kaydet
  let saveTimer = null;
  const schedule = () => {
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(async () => {
      try {
        if (!win || win.isDestroyed()) return;
        await saveLogSettings(operation, win.getBounds());
      } catch (_) {}
    }, 400);
  };
  win.on('move', schedule);
  win.on('resize', schedule);
  win.on('closed', () => {
    logger.off(`log:${operation}`, handler);
    windows.delete(operation);
  });
  return win;
}

function closeLogWindow(operation) {
  const w = windows.get(operation);
  if (w && !w.isDestroyed()) w.close();
  windows.delete(operation);
}

function isOpen(operation) {
  const w = windows.get(operation);
  return !!(w && !w.isDestroyed());
}

function listOpen() {
  const out = [];
  for (const [op, w] of windows.entries()) if (w && !w.isDestroyed()) out.push(op);
  return out;
}

module.exports = { openLogWindow, closeLogWindow, isOpen, listOpen, OPERATION_TITLES };

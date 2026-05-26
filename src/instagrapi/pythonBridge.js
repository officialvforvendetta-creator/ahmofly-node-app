// Python instagrapi köprüsü.
// Python script'i (python/ig_bridge.py) subprocess olarak çağırır,
// JSON stdin/stdout ile haberleşir. instagram-private-api (Node) yerine
// Python instagrapi kullanır — bot detection sorunu yok, doğrudan
// username:password:2fa ile login + profile_edit yapar.

const path = require('path');
const { spawn } = require('child_process');
const fs = require('fs');
const logger = require('../core/logger');

const SCRIPT_PATH = path.resolve(__dirname, '..', '..', 'python', 'ig_bridge.py');

// Python executable cache (otomatik tespit)
let _cachedPython = null;
let _pingChecked = false;

function _candidatePythonCommands() {
  const envPy = process.env.INSTAGRAPI_PYTHON || process.env.AHMOFLY_PYTHON;
  const list = [];
  if (envPy) list.push(envPy);
  if (process.platform === 'win32') {
    list.push('py', 'python', 'python3');
  } else {
    list.push('python3', 'python');
  }
  return list;
}

function _spawnPython(pythonCmd, args, payload, { timeoutMs = 90_000 } = {}) {
  return new Promise((resolve) => {
    let proc;
    try {
      proc = spawn(pythonCmd, args, { windowsHide: true });
    } catch (e) {
      resolve({ ok: false, error: `spawn hatası: ${e.message}`, type: 'SpawnError' });
      return;
    }
    let stdout = '';
    let stderr = '';
    let finished = false;
    const timer = setTimeout(() => {
      if (finished) return;
      try { proc.kill('SIGKILL'); } catch (_) {}
      finished = true;
      resolve({ ok: false, error: `Python timeout (${timeoutMs}ms)`, type: 'Timeout', stderr });
    }, timeoutMs);

    proc.stdout.on('data', (b) => { stdout += b.toString('utf8'); });
    proc.stderr.on('data', (b) => { stderr += b.toString('utf8'); });
    proc.on('error', (e) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      resolve({ ok: false, error: `spawn error: ${e.message}`, type: 'SpawnError', stderr });
    });
    proc.on('close', (code) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      const raw = stdout.trim();
      if (!raw) {
        resolve({
          ok: false,
          error: `Python boş çıktı (exit ${code})`,
          type: 'EmptyOutput',
          stderr: stderr.slice(0, 800),
        });
        return;
      }
      // Son satır JSON beklenir (önceki satırlar log olabilir)
      const lines = raw.split(/\r?\n/).filter(Boolean);
      const lastLine = lines[lines.length - 1];
      try {
        const parsed = JSON.parse(lastLine);
        if (stderr && stderr.trim()) {
          parsed._stderr = stderr.slice(0, 400);
        }
        resolve(parsed);
      } catch (e) {
        resolve({
          ok: false,
          error: `Python JSON parse hatası: ${e.message}`,
          type: 'ParseError',
          stdout_tail: raw.slice(-400),
          stderr: stderr.slice(0, 400),
        });
      }
    });

    try {
      proc.stdin.write(JSON.stringify(payload));
      proc.stdin.end();
    } catch (e) {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      try { proc.kill('SIGKILL'); } catch (_) {}
      resolve({ ok: false, error: `stdin yazma hatası: ${e.message}`, type: 'StdinError' });
    }
  });
}

async function _detectPython() {
  if (_cachedPython) return _cachedPython;
  for (const cmd of _candidatePythonCommands()) {
    const args = (cmd === 'py') ? ['-3', SCRIPT_PATH] : [SCRIPT_PATH];
    const res = await _spawnPython(cmd, args, { action: 'ping' }, { timeoutMs: 8000 });
    if (res && res.ok) {
      _cachedPython = { cmd, args: args.slice(0, args.length - 1) }; // SCRIPT_PATH'ı çıkar
      const ver = res.result?.instagrapi || '?';
      logger.info('instagrapi-py', `Python bridge hazır: ${cmd} (instagrapi=${ver})`);
      _pingChecked = true;
      return _cachedPython;
    }
  }
  throw new Error(
    'Python instagrapi köprüsü kurulamadı. ' +
    'Python 3 ve `instagrapi` paketinin kurulu olduğundan emin olun. ' +
    'Kurulum: `pip install instagrapi pyotp`. ' +
    'Veya INSTAGRAPI_PYTHON ortam değişkeniyle özel bir python yolunu belirtin.'
  );
}

async function callBridge(payload, { timeoutMs = 90_000 } = {}) {
  if (!fs.existsSync(SCRIPT_PATH)) {
    return { ok: false, error: `Python script bulunamadı: ${SCRIPT_PATH}`, type: 'MissingScript' };
  }
  let py;
  try {
    py = await _detectPython();
  } catch (e) {
    return { ok: false, error: e.message, type: 'PythonMissing' };
  }
  const args = [...py.args, SCRIPT_PATH];
  return _spawnPython(py.cmd, args, payload, { timeoutMs });
}

/** Hızlı sağlık kontrolü. UI'dan da çağrılabilir. */
async function ping() {
  try {
    const py = await _detectPython();
    return { ok: true, python: py.cmd };
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

/**
 * Tek hesap işlemi için yardımcı. Login + action'ı tek subprocess çağrısında yapar.
 * @param {object} args
 * @param {string} args.action - 'bio'|'full_name'|'username'|'link'|'link_and_bio'|'change_pic'|'set_public'|'account_info'
 * @param {string} args.username
 * @param {string} args.password
 * @param {string} [args.totpSecret]
 * @param {string|object} [args.proxy]
 * @param {string} [args.sessionPath]
 * @param {string} [args.logPrefix]
 * @param {object} [args.extra]   action-spesifik alanlar (bio, link, photo_path, new_username, full_name)
 */
async function runAction({
  action, username, password, totpSecret, proxy, sessionPath, logPrefix, extra = {}, timeoutMs,
}) {
  const payload = {
    action,
    username,
    password: password || '',
    totp_secret: totpSecret || '',
    proxy: proxy || null,
    session_path: sessionPath || '',
    log_prefix: logPrefix || `[${username}]`,
    ...extra,
  };
  return callBridge(payload, { timeoutMs: timeoutMs || 90_000 });
}

function sessionPathFor(profileDir) {
  return path.join(profileDir, '_instagrapi_py_session.json');
}

module.exports = {
  callBridge,
  runAction,
  ping,
  sessionPathFor,
  SCRIPT_PATH,
};

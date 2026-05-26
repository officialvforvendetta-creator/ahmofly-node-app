// Process-içi mutex + dosya kilidi ile güvenli JSON okuma/yazma.
// Python tarafındaki self.json_lock (threading.Lock) ile aynı amaçlı.

const fs = require('fs');
const fsp = require('fs').promises;
const path = require('path');
const lockfile = require('proper-lockfile');

const memoryLocks = new Map(); // file -> Promise zinciri

function chain(file, fn) {
  const prev = memoryLocks.get(file) || Promise.resolve();
  const next = prev.catch(() => {}).then(fn);
  memoryLocks.set(file, next.finally(() => {
    if (memoryLocks.get(file) === next) memoryLocks.delete(file);
  }));
  return next;
}

async function readJson(file, fallback = null) {
  return chain(file, async () => {
    try {
      const raw = await fsp.readFile(file, 'utf8');
      if (!raw.trim()) return fallback;
      return JSON.parse(raw);
    } catch (err) {
      if (err.code === 'ENOENT') return fallback;
      throw err;
    }
  });
}

async function writeJson(file, data) {
  return chain(file, async () => {
    await fsp.mkdir(path.dirname(file), { recursive: true });
    // Sadece dosya gerçekten varsa kilit dene (proper-lockfile yoksa hata fırlatır)
    let release = null;
    try {
      if (!fs.existsSync(file)) {
        await fsp.writeFile(file, '', 'utf8');
      }
      release = await lockfile.lock(file, { retries: { retries: 5, minTimeout: 25, maxTimeout: 200 } });
    } catch (err) {
      // Kilit alınamazsa yine de yazmaya devam et — tek kullanıcılı bir uygulama.
    }
    try {
      const tmp = file + '.tmp';
      await fsp.writeFile(tmp, JSON.stringify(data, null, 2), 'utf8');
      await fsp.rename(tmp, file);
    } finally {
      if (release) await release().catch(() => {});
    }
  });
}

async function updateJson(file, updater, fallback = {}) {
  return chain(file, async () => {
    let current = fallback;
    try {
      const raw = await fsp.readFile(file, 'utf8');
      if (raw.trim()) current = JSON.parse(raw);
    } catch (err) {
      if (err.code !== 'ENOENT') throw err;
    }
    const next = await updater(current);
    const tmp = file + '.tmp';
    await fsp.mkdir(path.dirname(file), { recursive: true });
    await fsp.writeFile(tmp, JSON.stringify(next ?? current, null, 2), 'utf8');
    await fsp.rename(tmp, file);
    return next ?? current;
  });
}

module.exports = { readJson, writeJson, updateJson };

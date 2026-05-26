// 2FA kodu üretici.
// Önce yerel (otplib) ile dener — internet bağımsız ve hızlı.
// Başarısız olursa Python sürümündeki gibi https://2fa.live/tok/<secret> fallback'i.

const { authenticator } = require('otplib');

authenticator.options = { window: 1 };

function normalizeSecret(secret) {
  if (!secret) return '';
  return String(secret).replace(/\s+/g, '').toUpperCase();
}

function generateLocal(secret) {
  const s = normalizeSecret(secret);
  if (!s) return null;
  try { return authenticator.generate(s); } catch (_) { return null; }
}

async function generateRemote(secret) {
  try {
    const url = `https://2fa.live/tok/${encodeURIComponent(secret)}`;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 10_000);
    const res = await fetch(url, { signal: ctrl.signal });
    clearTimeout(timer);
    if (!res.ok) return null;
    const data = await res.json();
    return data.token || null;
  } catch (_) {
    return null;
  }
}

async function get2faCode(secret) {
  const local = generateLocal(secret);
  if (local) return local;
  return generateRemote(secret);
}

module.exports = { get2faCode, generateLocal, generateRemote };

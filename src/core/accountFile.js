// Hesap dosyası parser'ı.
// Format 1 (proxy yok): username:password:2fa_secret
// Format 2 (proxy var): username:password:2fa_secret:ip:port:proxy_user:proxy_pass

const fsp = require('fs').promises;

function parseAccountLine(rawLine) {
  if (!rawLine) return null;
  const line = String(rawLine).trim();
  if (!line || line.startsWith('#')) return null;
  const parts = line.split(':');
  if (parts.length < 3) {
    return { raw: line, error: `Geçersiz format (en az 3 parça gerekli): ${line}` };
  }
  const [username, password, totpSecret, ...rest] = parts;
  const account = { raw: line, username: username.trim(), password, totpSecret };
  if (rest.length >= 4) {
    const [ip, port, proxyUser, proxyPass] = rest;
    account.proxy = {
      server: `http://${ip}:${port}`,
      host: ip,
      port: Number(port),
      username: proxyUser,
      password: proxyPass,
    };
  } else if (rest.length !== 0) {
    account.error = `Proxy parçaları eksik (ip:port:user:pass beklenir): ${line}`;
  }
  return account;
}

async function readAccountsFile(filePath) {
  const text = await fsp.readFile(filePath, 'utf8');
  return text
    .split(/\r?\n/)
    .map(parseAccountLine)
    .filter(Boolean);
}

module.exports = { parseAccountLine, readAccountsFile };

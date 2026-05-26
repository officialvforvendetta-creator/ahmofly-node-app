// instagram_gui.py: get_old_user_agents_for_old_ui + get_or_create_user_agent
// Eski IG UI'ı için sabit UA listesi + profil-başına persistent UA.

const fs = require('fs');
const path = require('path');

const OLD_UI_USER_AGENTS = [
  // Chrome 90 - Windows
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/90.0.4430.212 Safari/537.36',
  // Chrome 95 - Windows
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/95.0.4638.69 Safari/537.36',
  // Chrome 100 - Windows
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/100.0.4896.127 Safari/537.36',
  // Firefox 90 - Windows
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:90.0) Gecko/20100101 Firefox/90.0',
  // Firefox 95 - Windows
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:95.0) Gecko/20100101 Firefox/95.0',
  // Safari 14 - macOS
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 11_4) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/14.1.1 Safari/605.1.15',
];

function pickRandomUA(skipUA = null) {
  let pool = OLD_UI_USER_AGENTS;
  if (skipUA) pool = pool.filter(ua => ua !== skipUA);
  if (pool.length === 0) pool = OLD_UI_USER_AGENTS;
  return pool[Math.floor(Math.random() * pool.length)];
}

// Python get_or_create_user_agent: profil klasöründe _user_agent.txt sakla
function getOrCreateUserAgent(profileDir, { retry = 0 } = {}) {
  try {
    const file = path.join(profileDir, '_user_agent.txt');
    if (retry === 0 && fs.existsSync(file)) {
      const existing = fs.readFileSync(file, 'utf8').trim();
      if (existing) return existing;
    }
    const skip = (retry > 0 && fs.existsSync(file)) ? fs.readFileSync(file, 'utf8').trim() : null;
    const ua = pickRandomUA(skip);
    try { fs.mkdirSync(profileDir, { recursive: true }); } catch (_) {}
    fs.writeFileSync(file, ua, 'utf8');
    return ua;
  } catch (_) {
    return pickRandomUA();
  }
}

module.exports = { OLD_UI_USER_AGENTS, pickRandomUA, getOrCreateUserAgent };

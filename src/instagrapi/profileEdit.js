// Python instagram_gui.py: _instagrapi_apply_profile_link_and_bio +
// _instagrapi_strip_existing_bio_links + _instagrapi_remove_bio_links_by_ids
// karşılığı. instagram-private-api üzerine yazılmış sadeleştirilmiş port.

const fs = require('fs');
const logger = require('../core/logger');

function normalizeWebsiteUrl(url) {
  if (!url) return '';
  let u = String(url).trim().split('#')[0].trim();
  if (!u) return '';
  if (!/^https?:\/\//i.test(u)) u = 'https://' + u;
  return u;
}

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

function clampBio(bio) {
  if (!bio) return '';
  const t = String(bio).trim();
  return t.length > 150 ? t.slice(0, 150) : t;
}

// instagram-private-api'de bio_links için direkt yöntem her sürümde yok.
// O yüzden hem ig.account.removeBioLink (varsa) hem de raw private request fallback'i sağlıyoruz.
async function removeBioLinksByIds(ig, ids) {
  const cleanIds = (ids || [])
    .map(x => parseInt(String(x).trim(), 10))
    .filter(n => !Number.isNaN(n));
  if (cleanIds.length === 0) return null;

  if (typeof ig.account.removeBioLink === 'function') {
    try { return await ig.account.removeBioLink(cleanIds); } catch (_) { /* fall through */ }
  }
  // Raw private request — Python tarafında signed_body ile imzalanıyordu
  try {
    const userId = ig.state.cookieUserId;
    const uuid = ig.state.uuid;
    const signed = ig.request.sign({
      _uid: String(userId),
      _uuid: uuid,
      link_ids: cleanIds,
    });
    return await ig.request.send({
      url: '/api/v1/accounts/remove_bio_links/',
      method: 'POST',
      form: signed,
    });
  } catch (e) {
    return null;
  }
}

async function fetchCurrentBioLinks(ig) {
  try {
    const r = await ig.request.send({
      url: '/api/v1/accounts/current_user/?edit=true',
      method: 'GET',
    });
    const body = r.body || {};
    const user = body.user || {};
    return user.bio_links || [];
  } catch (_) { return []; }
}

async function stripExistingBioLinks(ig, username) {
  for (let attempt = 0; attempt < 5; attempt++) {
    const links = await fetchCurrentBioLinks(ig);
    if (!links || links.length === 0) return true;
    const ids = links
      .map(L => L.link_id ?? L.id)
      .filter(x => x !== undefined && x !== null);
    if (ids.length === 0) return true;
    await removeBioLinksByIds(ig, ids);
    await sleep(800 + Math.random() * 600);
  }
  return false;
}

async function applyProfileLinkAndBio(ig, username, rawLink, rawBio) {
  const link = rawLink ? normalizeWebsiteUrl(rawLink) : '';
  const bio = clampBio(rawBio);

  if (!link) {
    if (bio) {
      try {
        if (typeof ig.account.setBiography === 'function') {
          await ig.account.setBiography(bio);
        } else {
          await ig.account.editProfile({ biography: bio });
        }
        logger.success('instagrapi', `📝 [${username}] Bio güncellendi: ${bio.slice(0, 50)}...`);
      } catch (e) {
        logger.warn('instagrapi', `[${username}] Bio güncellenemedi: ${e.message}`);
      }
    }
    return;
  }

  logger.info('instagrapi', `🧹 [${username}] Eski bio link'leri temizleniyor`);
  await stripExistingBioLinks(ig, username);
  await sleep(1200 + Math.random() * 800);

  // Önce tek istekte dene (edit_profile external_url + biography)
  let combinedDone = false;
  if (bio) {
    try {
      await ig.account.editProfile({ external_url: link, biography: bio });
      logger.success('instagrapi', `🔗📝 [${username}] Link + bio tek istekte güncellendi`);
      combinedDone = true;
    } catch (e) {
      const low = (e.message || '').toLowerCase();
      logger.warn('instagrapi', `[${username}] Tek istek başarısız, ayrı denenecek: ${e.message}`);
      if (low.includes('blacklist') || low.includes('not allowed') || low.includes('incorrect')) {
        logger.warn('instagrapi', `💡 [${username}] URL reddedilmiş olabilir.`);
      }
    }
  }

  if (combinedDone) return;

  let lastErr = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    // 1) setExternalUrl (varsa)
    if (typeof ig.account.setExternalUrl === 'function') {
      try {
        await ig.account.setExternalUrl(link);
        logger.success('instagrapi', `🔗 [${username}] Link eklendi (setExternalUrl)`);
        if (bio) {
          try {
            await ig.account.editProfile({ biography: bio });
            logger.success('instagrapi', `📝 [${username}] Bio ayrı adımda güncellendi`);
          } catch (be) {
            logger.warn('instagrapi', `[${username}] Bio (ayrı) hatası: ${be.message}`);
          }
        }
        return;
      } catch (e) { lastErr = e; logger.warn('instagrapi', `[${username}] setExternalUrl denemesi ${attempt + 1}/2: ${e.message}`); }
    }
    // 2) editProfile(external_url)
    try {
      await ig.account.editProfile({ external_url: link });
      logger.success('instagrapi', `🔗 [${username}] Link eklendi (editProfile)`);
      if (bio) {
        try {
          await ig.account.editProfile({ biography: bio });
        } catch (be) {
          logger.warn('instagrapi', `[${username}] Bio (ayrı) hatası: ${be.message}`);
        }
      }
      return;
    } catch (e2) {
      lastErr = e2;
      logger.warn('instagrapi', `[${username}] editProfile(url) denemesi ${attempt + 1}/2: ${e2.message}`);
      const low = (e2.message || '').toLowerCase();
      if (low.includes('blacklist') || low.includes('not allowed')) {
        logger.warn('instagrapi', `💡 [${username}] URL kara listede olabilir.`);
      }
      await sleep(1500 + Math.random() * 1000);
    }
  }
  if (lastErr) throw lastErr;
}

async function changeProfilePicture(ig, username, photoPath) {
  if (!fs.existsSync(photoPath)) throw new Error(`Foto bulunamadı: ${photoPath}`);
  const buffer = fs.readFileSync(photoPath);
  if (typeof ig.account.changeProfilePicture !== 'function') {
    throw new Error('Bu instagram-private-api sürümünde profil resmi değişimi desteklenmiyor');
  }
  await ig.account.changeProfilePicture(buffer);
  logger.success('instagrapi', `🖼️ [${username}] Profil resmi güncellendi`);
}

async function setAccountPublic(ig, username) {
  try {
    const info = await ig.account.currentUser();
    if (info && info.is_private) {
      if (typeof ig.account.setPublic === 'function') {
        await ig.account.setPublic();
        logger.success('instagrapi', `🔓 [${username}] Hesap herkese açık yapıldı`);
      } else {
        logger.warn('instagrapi', `[${username}] setPublic yöntemi bulunamadı`);
      }
    } else {
      logger.info('instagrapi', `[${username}] Hesap zaten herkese açık`);
    }
  } catch (e) {
    logger.warn('instagrapi', `[${username}] Gizlilik ayarı hatası: ${e.message}`);
  }
}

module.exports = {
  applyProfileLinkAndBio,
  stripExistingBioLinks,
  removeBioLinksByIds,
  fetchCurrentBioLinks,
  changeProfilePicture,
  setAccountPublic,
  normalizeWebsiteUrl,
  clampBio,
};

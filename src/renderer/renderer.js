// Renderer (UI) tarafı. Preload üzerinden expose edilen window.api ile main process'e konuşur.

const $ = (id) => document.getElementById(id);

let currentCategory = null;
let categories = {};
let profiles = {};

async function refreshBaseDir() {
  const base = await api.system.getBaseDir();
  $('baseDir').textContent = base;
}

async function refreshCategories() {
  categories = (await api.categories.list()) || {};
  const sel = $('categorySelect');
  const previous = currentCategory;
  sel.innerHTML = '';
  for (const name of Object.keys(categories)) {
    const opt = document.createElement('option');
    opt.value = name;
    opt.textContent = name;
    sel.appendChild(opt);
  }
  if (Object.keys(categories).length === 0) {
    sel.innerHTML = '<option value="">— Kategori yok, ekle —</option>';
    currentCategory = null;
  } else {
    currentCategory = previous && categories[previous] ? previous : Object.keys(categories)[0];
    sel.value = currentCategory;
  }
  updateCategoryInfo();
  await refreshProfiles();
}

function updateCategoryInfo() {
  const info = $('categoryInfo');
  if (!currentCategory) {
    info.textContent = '📂 Kategori seçilmedi';
    return;
  }
  const c = categories[currentCategory] || {};
  const count = Object.keys(profiles).length;
  const desc = c.description ? ` · ${c.description}` : '';
  info.textContent = `📂 Aktif Kategori: ${currentCategory} | Hesap Sayısı: ${count} | Oluşturuldu: ${c.created_at || '—'}${desc}`;
}

async function refreshProfiles() {
  if (!currentCategory) {
    profiles = {};
    renderProfiles();
    return;
  }
  profiles = (await api.profiles.list(currentCategory)) || {};
  renderProfiles();
}

function renderProfiles() {
  const body = $('profilesBody');
  const filter = ($('filterInput').value || '').trim().toLowerCase();
  body.innerHTML = '';
  const usernames = Object.keys(profiles).sort();
  let shown = 0;
  for (const username of usernames) {
    if (filter && !username.toLowerCase().includes(filter)) continue;
    const p = profiles[username];
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td><input type="checkbox" class="row-check" data-username="${escapeAttr(username)}" /></td>
      <td>${escapeHtml(username)}</td>
      <td class="status-${escapeAttr(p.status || 'unknown')}">${escapeHtml(p.status || 'unknown')}</td>
      <td>${escapeHtml(p.login_method || 'normal')}</td>
      <td>${escapeHtml(p.created_at || '—')}</td>
      <td>
        <button class="btn open-btn" data-username="${escapeAttr(username)}">Aç</button>
        <button class="btn btn-danger del-btn" data-username="${escapeAttr(username)}">Sil</button>
      </td>
    `;
    body.appendChild(tr);
    shown++;
  }
  $('profilesStats').textContent = `${shown} / ${usernames.length} profil`;
  updateCategoryInfo();

  body.querySelectorAll('.open-btn').forEach(btn => {
    btn.addEventListener('click', () => openProfile(btn.dataset.username));
  });
  body.querySelectorAll('.del-btn').forEach(btn => {
    btn.addEventListener('click', () => deleteProfile(btn.dataset.username));
  });
  body.querySelectorAll('.row-check').forEach(chk => {
    chk.addEventListener('change', updateSelectionInfo);
  });
  updateSelectionInfo();
}

async function openProfile(username) {
  try {
    const sessionCheck = $('sessionCheckChk').checked;
    const autoRelogin = $('autoReloginChk').checked;
    const res = await api.profiles.open(currentCategory, username, { sessionCheck, autoRelogin });
    if (res.alreadyOpen) logLine('warn', `[${username}] Zaten açık.`);
    else logLine('info', `[${username}] Açıldı — status: ${res.status}${res.error ? ' (' + res.error + ')' : ''}`);
  } catch (e) {
    logLine('error', `[${username}] Açılamadı: ${e.message}`);
  }
}

async function deleteProfile(username) {
  if (!confirm(`'${username}' profili kalıcı olarak silinsin mi? (Chrome user-data dahil)`)) return;
  try {
    await api.profiles.remove(currentCategory, username, true);
    logLine('success', `[${username}] silindi.`);
    await refreshProfiles();
  } catch (e) {
    logLine('error', `[${username}] silinemedi: ${e.message}`);
  }
}

// ---- Toplu profil aç / sil ----
let _bulkOpenPending = [];

function openBulkOpenModal(selected) {
  _bulkOpenPending = selected;
  const modal = $('bulkOpenModal');
  $('bulkOpenModalInfo').textContent = `${selected.length} profil açılacak`;
  $('bulkOpenModalSession').checked = $('sessionCheckChk').checked;
  const sec = parseInt($('bulkOpenTimeout').value, 10);
  $('bulkOpenModalSeconds').value = String(Number.isFinite(sec) ? sec : 60);
  modal.classList.remove('hidden');
  modal.setAttribute('aria-hidden', 'false');
  setTimeout(() => $('bulkOpenModalSeconds').focus(), 50);
}

function closeBulkOpenModal() {
  const modal = $('bulkOpenModal');
  modal.classList.add('hidden');
  modal.setAttribute('aria-hidden', 'true');
  _bulkOpenPending = [];
}

async function runBulkOpen(selected, useSession, autoCloseSeconds) {
  $('bulkOpenTimeout').value = String(autoCloseSeconds);
  $('bulkOpenProfilesBtn').disabled = true;
  logLine('info', `Toplu açma başlıyor: ${selected.length} profil, süre: ${autoCloseSeconds > 0 ? autoCloseSeconds + 'sn' : 'sınırsız'}`);
  try {
    const r = await api.profiles.openBulk(currentCategory, selected, {
      sessionCheck: useSession,
      autoRelogin: useSession || $('autoReloginChk').checked,
      batchSize: 4,
      autoCloseSeconds,
    });
    logLine('success', `Toplu açma — ok:${r.success} fail:${r.fail} / ${r.total}`);
    if (r.results) {
      r.results.slice(0, 8).forEach(x => {
        logLine(x.status === 'success' ? 'success' : 'error', `[${x.username}] ${x.message}`);
      });
      if (r.results.length > 8) logLine('info', `... +${r.results.length - 8} profil daha`);
    }
    const closeMsg = autoCloseSeconds > 0
      ? `\n\n⏰ Tarayıcılar ${autoCloseSeconds} sn sonra kapanacak.`
      : '\n\nTarayıcılar açık kalacak (otomatik kapanma yok).';
    alert(`Toplu açma tamamlandı.\n✅ ${r.success} başarılı\n❌ ${r.fail} başarısız${closeMsg}`);
  } catch (e) {
    logLine('error', 'Toplu açma hatası: ' + e.message);
    alert('Toplu açma hatası: ' + e.message);
  } finally {
    $('bulkOpenProfilesBtn').disabled = false;
  }
}

$('bulkOpenProfilesBtn').addEventListener('click', () => {
  if (!currentCategory) return alert('Kategori seç.');
  const selected = getSelectedUsernames();
  if (selected.length === 0) return alert('En az bir profil seç.');
  openBulkOpenModal(selected);
});

$('bulkOpenModalCancel').addEventListener('click', () => closeBulkOpenModal());
$('bulkOpenModalBackdrop').addEventListener('click', () => closeBulkOpenModal());

$('bulkOpenModalStart').addEventListener('click', async () => {
  const selected = _bulkOpenPending.slice();
  if (selected.length === 0) { closeBulkOpenModal(); return; }
  const useSession = $('bulkOpenModalSession').checked;
  const autoCloseSeconds = Math.max(0, parseInt($('bulkOpenModalSeconds').value, 10) || 0);
  closeBulkOpenModal();
  await runBulkOpen(selected, useSession, autoCloseSeconds);
});

$('bulkOpenModalSeconds').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') $('bulkOpenModalStart').click();
  if (e.key === 'Escape') closeBulkOpenModal();
});

$('bulkDeleteProfilesBtn').addEventListener('click', async () => {
  if (!currentCategory) return alert('Kategori seç.');
  const selected = getSelectedUsernames();
  if (selected.length === 0) return alert('Silinecek profilleri seç.');

  let preview = selected.slice(0, 10).map(u => `• ${u}`).join('\n');
  if (selected.length > 10) preview += `\n... ve ${selected.length - 10} profil daha`;

  const msg =
    `Seçili ${selected.length} profili silmek istediğinizden emin misiniz?\n\n` +
    'Bu işlem geri alınamaz!\n\nSilinecek profiller:\n' + preview;

  if (!confirm(msg)) return;

  $('bulkDeleteProfilesBtn').disabled = true;
  try {
    const r = await api.profiles.removeBulk(currentCategory, selected);
    logLine('success', `Toplu silme — silinen:${r.deleted} fail:${r.failed} / ${r.total}`);
    await refreshProfiles();
    alert(`Toplu silme tamamlandı!\n✅ Silinen: ${r.deleted}\n❌ Başarısız: ${r.failed}`);
  } catch (e) {
    logLine('error', 'Toplu silme hatası: ' + e.message);
  } finally {
    $('bulkDeleteProfilesBtn').disabled = false;
  }
});

// ---- Kategori modal (Python add_category / edit_category dialog) ----
let categoryModalMode = 'add';

function openCategoryModal(mode) {
  categoryModalMode = mode;
  const modal = $('categoryModal');
  const title = $('categoryModalTitle');
  const nameInput = $('categoryModalName');
  const descInput = $('categoryModalDesc');

  if (mode === 'edit') {
    if (!currentCategory) return alert('Lütfen bir kategori seçin!');
    title.textContent = 'Kategori Düzenle';
    nameInput.value = currentCategory;
    descInput.value = categories[currentCategory]?.description || '';
  } else {
    title.textContent = 'Yeni Kategori Ekle';
    nameInput.value = '';
    descInput.value = '';
  }

  modal.classList.remove('hidden');
  modal.setAttribute('aria-hidden', 'false');
  setTimeout(() => nameInput.focus(), 50);
}

function closeCategoryModal() {
  const modal = $('categoryModal');
  modal.classList.add('hidden');
  modal.setAttribute('aria-hidden', 'true');
}

async function saveCategoryModal() {
  const name = ($('categoryModalName').value || '').trim();
  if (!name) return alert('Kategori adı boş olamaz!');

  try {
    if (categoryModalMode === 'add') {
      if (categories[name]) return alert('Bu kategori adı zaten mevcut!');
      await api.categories.add(name, ($('categoryModalDesc').value || '').trim());
      logLine('success', `'${name}' kategorisi oluşturuldu!`);
      currentCategory = name;
    } else {
      if (!currentCategory) return;
      if (name !== currentCategory && categories[name]) {
        return alert('Bu kategori adı zaten mevcut!');
      }
      await api.categories.edit(
        currentCategory,
        name,
        ($('categoryModalDesc').value || '').trim()
      );
      logLine('success', `Kategori güncellendi: ${name}`);
      currentCategory = name;
    }
    closeCategoryModal();
    await refreshCategories();
  } catch (e) {
    alert(e.message);
  }
}

$('addCategoryBtn').addEventListener('click', () => openCategoryModal('add'));
$('editCategoryBtn').addEventListener('click', () => openCategoryModal('edit'));
$('categoryModalSave').addEventListener('click', () => saveCategoryModal());
$('categoryModalCancel').addEventListener('click', () => closeCategoryModal());
$('categoryModalBackdrop').addEventListener('click', () => closeCategoryModal());
$('categoryModalName').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') saveCategoryModal();
  if (e.key === 'Escape') closeCategoryModal();
});

$('deleteCategoryBtn').addEventListener('click', async () => {
  if (!currentCategory) return alert('Lütfen bir kategori seçin!');
  if (Object.keys(categories).length <= 1) {
    return alert('En az bir kategori olmalı! Kategori silinemez.');
  }
  const msg =
    `'${currentCategory}' kategorisini silmek istediğinizden emin misiniz?\n\n` +
    'Bu işlem geri alınamaz ve kategorideki tüm profiller silinecektir!';
  if (!confirm(msg)) return;
  const deleted = currentCategory;
  try {
    await api.categories.remove(deleted, true);
    logLine('success', `'${deleted}' kategorisi silindi!`);
    currentCategory = null;
    await refreshCategories();
  } catch (e) {
    alert(e.message);
  }
});

$('categorySelect').addEventListener('change', async (e) => {
  currentCategory = e.target.value || null;
  updateCategoryInfo();
  await refreshProfiles();
  await refreshSchedulerList();
});

// ---- Hesap dosyası ----
$('browseFileBtn').addEventListener('click', async () => {
  const p = await api.accounts.pickFile();
  if (p) $('filePath').value = p;
});

$('previewFileBtn').addEventListener('click', async () => {
  const file = $('filePath').value.trim();
  if (!file) return alert('Önce bir dosya seç.');
  try {
    const accounts = await api.accounts.preview(file);
    const preview = $('filePreview');
    preview.innerHTML = '';
    accounts.slice(0, 50).forEach((a, i) => {
      const div = document.createElement('div');
      const tag = a.error
        ? `<span style="color:#d23a30">[HATA]</span>`
        : (a.proxy ? '<span style="color:#405DE6">[proxy]</span>' : '');
      div.innerHTML = `${i + 1}. ${tag} ${escapeHtml(a.username || '—')} ${a.error ? '· ' + escapeHtml(a.error) : ''}`;
      preview.appendChild(div);
    });
    if (accounts.length > 50) {
      const div = document.createElement('div');
      div.className = 'muted';
      div.textContent = `… +${accounts.length - 50} daha`;
      preview.appendChild(div);
    }
    logLine('info', `${accounts.length} hesap satırı yüklendi.`);
  } catch (e) {
    alert('Önizleme hatası: ' + e.message);
  }
});

$('pickReelsCheckVideoBtn').addEventListener('click', async () => {
  const p = await api.ops.pickVideo();
  if (p) $('reelsCheckVideo').value = p;
});
$('clearReelsCheckVideoBtn').addEventListener('click', () => {
  $('reelsCheckVideo').value = '';
});

$('startCreateBtn').addEventListener('click', async () => {
  if (!currentCategory) return alert('Önce bir kategori seç.');
  const file = $('filePath').value.trim();
  if (!file) return alert('Önce hesap dosyası seç.');
  const batchSize = parseInt($('batchSize').value, 10) || 6;
  const reelsCheckVideo = $('reelsCheckVideo').value.trim() || null;
  const reelsTxt = reelsCheckVideo ? `\n+ Reels kontrolü: ${reelsCheckVideo.split(/[\\/]/).pop()}` : '';
  if (!confirm(`'${currentCategory}' kategorisi için ${file} işlenecek (paralel: ${batchSize}).${reelsTxt}\nDevam?`)) return;
  $('startCreateBtn').disabled = true;
  try {
    const res = await api.browser.createProfilesFromFile(currentCategory, file, batchSize, reelsCheckVideo);
    if (res?.summary) {
      const s = res.summary;
      logLine('success', `Tamamlandı — toplam:${s.total} ok:${s.success} suspended:${s.suspended} 2fa:${s.twofa} fail:${s.failed}`);
    }
    await refreshProfiles();
  } catch (e) {
    logLine('error', 'İşlem hatası: ' + e.message);
  } finally {
    $('startCreateBtn').disabled = false;
  }
});

// ---- Video paylaşımı ----
$('pickVideoBtn').addEventListener('click', async () => {
  const p = await api.ops.pickVideo();
  if (p) $('videoPath').value = p;
});
$('startVideoBtn').addEventListener('click', async () => {
  if (!currentCategory) return alert('Kategori seç.');
  const videoPath = $('videoPath').value.trim();
  if (!videoPath) return alert('Önce video seç.');
  const selected = getSelectedUsernames();
  if (selected.length === 0) return alert('En az bir profil seç (tabloda).');
  const description = $('videoDesc').value || '';
  const batchSize = parseInt($('videoBatch').value, 10) || 4;
  if (!confirm(`${selected.length} profile video paylaşılacak (paralel: ${batchSize}). Devam?`)) return;
  $('startVideoBtn').disabled = true;
  try {
    const res = await api.ops.uploadVideoBatch(currentCategory, selected, videoPath, description, batchSize);
    const s = res.summary;
    logLine('success', `Video — total:${s.total} ok:${s.ok} suspended:${s.suspended} fail:${s.fail}`);
  } catch (e) {
    logLine('error', 'Video paylaşımı hatası: ' + e.message);
  } finally {
    $('startVideoBtn').disabled = false;
  }
});

// ---- Profil resmi ----
$('pickPhotoBtn').addEventListener('click', async () => {
  const p = await api.ops.pickPhoto();
  if (p) $('photoPath').value = p;
});
$('startPhotoBtn').addEventListener('click', async () => {
  if (!currentCategory) return alert('Kategori seç.');
  const photoPath = $('photoPath').value.trim();
  if (!photoPath) return alert('Önce foto seç.');
  const selected = getSelectedUsernames();
  if (selected.length === 0) return alert('En az bir profil seç.');
  const batchSize = parseInt($('photoBatch').value, 10) || 5;
  if (!confirm(`${selected.length} profilin resmi değişecek. Devam?`)) return;
  $('startPhotoBtn').disabled = true;
  try {
    const res = await api.ops.changeProfilePicBatch(currentCategory, selected, photoPath, batchSize);
    const s = res.summary;
    logLine('success', `Profil resmi — total:${s.total} ok:${s.ok} fail:${s.fail}`);
  } catch (e) {
    logLine('error', 'Profil resmi hatası: ' + e.message);
  } finally {
    $('startPhotoBtn').disabled = false;
  }
});

// ---- instagram-private-api ----
$('pickInstaFileBtn').addEventListener('click', async () => {
  const p = await api.insta.pickAccountsFile();
  if (p) $('instaAccountsFile').value = p;
});
$('pickInstaPicBtn').addEventListener('click', async () => {
  const p = await api.ops.pickPhoto();
  if (p) $('instaPicPath').value = p;
});
$('instaRunBtn').addEventListener('click', async () => {
  if (!currentCategory) return alert('Kategori seç.');
  const file = $('instaAccountsFile').value.trim();
  if (!file) return alert('Hesap dosyası seç.');
  const tasks = {
    link: $('instaLink').value.trim(),
    bio: $('instaBio').value.trim(),
    profilePicPath: $('instaPicPath').value.trim() || undefined,
    makePublic: $('instaPublic').checked,
  };
  const batchSize = parseInt($('instaBatch').value, 10) || 6;
  if (!tasks.link && !tasks.bio && !tasks.profilePicPath && !tasks.makePublic) {
    return alert('Hiç görev seçilmedi (link/bio/foto/public).');
  }
  $('instaRunBtn').disabled = true;
  try {
    const res = await api.insta.runProfileEdit(currentCategory, file, tasks, batchSize);
    const s = res.summary;
    logLine('success', `Instagrapi — total:${s.total} ok:${s.ok} fail:${s.fail}`);
  } catch (e) {
    logLine('error', 'Instagrapi hatası: ' + e.message);
  } finally {
    $('instaRunBtn').disabled = false;
  }
});
$('instaClearLinksBtn').addEventListener('click', async () => {
  if (!currentCategory) return alert('Kategori seç.');
  const file = $('instaAccountsFile').value.trim();
  if (!file) return alert('Hesap dosyası seç.');
  const batchSize = parseInt($('instaBatch').value, 10) || 6;
  $('instaClearLinksBtn').disabled = true;
  try {
    const res = await api.insta.clearBioLinks(currentCategory, file, batchSize);
    const s = res.summary;
    logLine('success', `Bio link temizleme — total:${s.total} ok:${s.ok} fail:${s.fail}`);
  } catch (e) {
    logLine('error', 'Hata: ' + e.message);
  } finally {
    $('instaClearLinksBtn').disabled = false;
  }
});

function getSelectedUsernames() {
  return Array.from(document.querySelectorAll('.row-check:checked')).map(c => c.dataset.username);
}

function updateSelectionInfo() {
  const el = $('selectionInfo');
  if (!el) return;
  const n = getSelectedUsernames().length;
  el.textContent = `Seçili: ${n}`;
}

// ---- Toplu bio / name / username ----
$('bulkBioBtn').addEventListener('click', async () => {
  if (!currentCategory) return alert('Kategori seç.');
  const selected = getSelectedUsernames();
  if (selected.length === 0) return alert('En az bir profil seç.');
  const newBio = $('bulkBio').value;
  if (!confirm(`${selected.length} profil için bio güncellenecek. Devam?`)) return;
  $('bulkBioBtn').disabled = true;
  try {
    const r = await api.bulk.bio(currentCategory, selected, newBio, 5);
    logLine('success', `Bio — total:${r.total} ok:${r.ok} fail:${r.fail}`);
  } catch (e) { logLine('error', 'Bio hatası: ' + e.message); }
  finally { $('bulkBioBtn').disabled = false; }
});

// --- Bulk Ad + Username (TEK BUTONLA, Account Center) ---
function _cleanUsernameForProfile(name) {
  return String(name || '').trim().replace(/[^A-Za-z0-9_.\-]/g, '_');
}

function _buildUsernameMapping(selected, raw) {
  const text = (raw || '').trim();
  if (!text) return { mapping: [], mode: null, error: 'Liste/şablon boş.' };

  // ŞABLON modu: tek satır ve içinde {n} veya {old} var
  const lines = text.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
  const isTemplate = (lines.length === 1) && (lines[0].includes('{n}') || lines[0].includes('{old}'));

  if (isTemplate) {
    const pattern = lines[0];
    const mapping = selected.map((old, idx) => {
      const to = pattern.replace(/\{n\}/g, String(idx + 1)).replace(/\{old\}/g, old);
      return { from: old, to: _cleanUsernameForProfile(to) };
    });
    return { mapping, mode: 'şablon' };
  }

  // LİSTE modu: her satır bir yeni username
  if (lines.length < selected.length) {
    return { mapping: [], mode: 'liste',
      error: `Liste yetersiz: ${selected.length} profil seçili, ${lines.length} satır var.` };
  }
  const seen = new Set();
  const mapping = [];
  for (let i = 0; i < selected.length; i++) {
    const newName = _cleanUsernameForProfile(lines[i]);
    if (!newName) return { mapping: [], mode: 'liste', error: `Satır ${i + 1} boş.` };
    if (seen.has(newName.toLowerCase())) {
      return { mapping: [], mode: 'liste', error: `Tekrar eden username: "${newName}" (satır ${i + 1})` };
    }
    seen.add(newName.toLowerCase());
    mapping.push({ from: selected[i], to: newName });
  }
  return { mapping, mode: 'liste' };
}

// Textarea değiştikçe live preview
const _usernameListEl = $('bulkUsernameList');
const _usernameInfoEl = $('bulkUsernameInfo');
function _updateUsernameInfo() {
  const text = (_usernameListEl.value || '').trim();
  if (!text) { _usernameInfoEl.textContent = 'Boş'; return; }
  const lines = text.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
  if (lines.length === 1 && (lines[0].includes('{n}') || lines[0].includes('{old}'))) {
    _usernameInfoEl.textContent = `📐 Şablon modu: "${lines[0]}"`;
  } else {
    _usernameInfoEl.textContent = `📋 Liste modu: ${lines.length} satır`;
  }
}
_usernameListEl.addEventListener('input', _updateUsernameInfo);

$('bulkUsernamePickFile').addEventListener('click', async () => {
  try {
    const p = await api.system.pickTextFile('Yeni username listesi (her satıra bir tane)');
    if (!p) return;
    const text = await api.system.readTextFile(p);
    if (text != null) {
      _usernameListEl.value = text.trim();
      _updateUsernameInfo();
    }
  } catch (e) {
    alert('Dosya okunamadı: ' + e.message);
  }
});

// "Uygula (Ad + Username)" butonu — hem ad input'unu hem username textarea'sını okur,
// Account Center modal akışıyla TEK seferde uygular.
$('bulkUsernameBtn').addEventListener('click', async () => {
  if (!currentCategory) return alert('Kategori seç.');
  const selected = getSelectedUsernames();
  if (selected.length === 0) return alert('En az bir profil seç.');

  const newName = ($('bulkName').value || '').trim();
  const usersRaw = (_usernameListEl.value || '').trim();

  if (!newName && !usersRaw) {
    return alert('Tam ad veya Username listesinden en az birini doldurun.');
  }

  // Username için liste/şablon parse — ad için tek değer (herkese aynı)
  let userList = null;
  if (usersRaw) {
    const { mapping, error } = _buildUsernameMapping(selected, usersRaw);
    if (error) return alert(error);
    if (mapping.length === 0) return alert('Username eşleştirme oluşturulamadı.');
    userList = mapping; // [{from, to}]
  }

  // Final mapping
  const mapping = selected.map((from, i) => ({
    from,
    newName: newName || '',
    newUsername: userList ? userList[i].to : '',
  }));

  const preview = mapping.slice(0, 5).map(m =>
    `  ${m.from}  →  ad:"${m.newName || '-'}"  user:"${m.newUsername || '-'}"`
  ).join('\n');
  const more = mapping.length > 5 ? `\n  ... (+${mapping.length - 5} daha)` : '';
  const summary = `${mapping.length} profil için Account Center üzerinden:` +
    (newName ? `\n  • Ad → "${newName}"` : '') +
    (userList ? `\n  • Username → liste eşleşmesi (${userList.length} satır)` : '') +
    `\n\n${preview}${more}\n\nDevam?`;
  if (!confirm(summary)) return;

  const batchSize = parseInt(($('bulkNameUsernameBatch') && $('bulkNameUsernameBatch').value) || '3', 10) || 3;
  $('bulkUsernameBtn').disabled = true;
  try {
    const r = await api.bulk.nameAndUsername(currentCategory, mapping, batchSize);
    logLine('success',
      `Ad+Username — total:${r.total} ok:${r.ok} fail:${r.fail} ` +
      `[both:${r.both} nameOnly:${r.nameOnly} userOnly:${r.usernameOnly} ` +
      `unavailable:${r.usernameUnavailable}]`
    );
    await refreshProfiles();
  } catch (e) { logLine('error', 'Ad+Username hatası: ' + e.message); }
  finally { $('bulkUsernameBtn').disabled = false; }
});

// ---- Cookie login ----
$('pickCookieFileBtn').addEventListener('click', async () => {
  const p = await api.cookie.pickFile();
  if (p) $('cookieFile').value = p;
});
$('cookieRunBtn').addEventListener('click', async () => {
  if (!currentCategory) return alert('Kategori seç.');
  const file = $('cookieFile').value.trim();
  if (!file) return alert('Cookie dosyası seç.');
  const batchSize = parseInt($('cookieBatch').value, 10) || 4;
  if (!confirm(`Cookie ile login (paralel: ${batchSize}). Devam?`)) return;
  $('cookieRunBtn').disabled = true;
  try {
    const r = await api.cookie.runBatch(currentCategory, file, batchSize);
    const s = r.summary;
    logLine('success', `Cookie login — total:${s.total} ok:${s.ok} suspended:${s.suspended} fail:${s.fail}`);
    await refreshProfiles();
  } catch (e) { logLine('error', 'Cookie hatası: ' + e.message); }
  finally { $('cookieRunBtn').disabled = false; }
});

// ---- Story like ----
$('pickStoryFileBtn').addEventListener('click', async () => {
  const p = await api.story.pickTargetsFile();
  if (p) $('storyTargetsFile').value = p;
});
$('storyRunBtn').addEventListener('click', async () => {
  if (!currentCategory) return alert('Kategori seç.');
  const selected = getSelectedUsernames();
  if (selected.length === 0) return alert('En az bir profil seç.');
  const file = $('storyTargetsFile').value.trim();
  if (!file) return alert('Hedef dosyası seç.');
  const batchSize = parseInt($('storyBatch').value, 10) || 4;
  if (!confirm(`${selected.length} profil hedef listesine story like atacak. Devam?`)) return;
  $('storyRunBtn').disabled = true;
  try {
    const r = await api.story.runBatch(currentCategory, selected, file, batchSize);
    const s = r.summary;
    logLine('success', `Story like — ok:${s.ok} fail:${s.fail} no_story:${s.noStory}`);
  } catch (e) { logLine('error', 'Story like hatası: ' + e.message); }
  finally { $('storyRunBtn').disabled = false; }
});

// ---- Reels warning ----
$('pickReelsVideoBtn').addEventListener('click', async () => {
  const p = await api.ops.pickVideo();
  if (p) $('reelsVideoPath').value = p;
});
$('reelsRunBtn').addEventListener('click', async () => {
  if (!currentCategory) return alert('Kategori seç.');
  const selected = getSelectedUsernames();
  if (selected.length === 0) return alert('En az bir profil seç.');
  const video = $('reelsVideoPath').value.trim();
  if (!video) return alert('Test video seç.');
  const batchSize = parseInt($('reelsBatch').value, 10) || 4;
  if (!confirm(`${selected.length} profilde Reels uyarısı kontrol edilecek. Devam?`)) return;
  $('reelsRunBtn').disabled = true;
  try {
    const r = await api.reels.runWarningCheck(currentCategory, selected, video, batchSize);
    const s = r.summary;
    logLine('success', `Reels uyarı — warning:${s.warning} ok:${s.no_warning} suspended:${s.suspended} fail:${s.fail}`);
  } catch (e) { logLine('error', 'Reels uyarı hatası: ' + e.message); }
  finally { $('reelsRunBtn').disabled = false; }
});

// ---- Scheduler ----
async function refreshSchedulerStatus() {
  try {
    const s = await api.sched.status();
    $('schedStatus').textContent = s.running ? '🟢 Çalışıyor' : '🔴 Durdu';
  } catch (_) {}
}
async function refreshSchedulerList() {
  if (!currentCategory) { $('schedList').innerHTML = ''; return; }
  const items = await api.sched.list(currentCategory);
  const el = $('schedList');
  el.innerHTML = '';
  if (!items || items.length === 0) { el.innerHTML = '<div class="muted">Planlama yok.</div>'; return; }
  items.forEach(s => {
    const div = document.createElement('div');
    const dot = s.active ? '🟢' : '⚪';
    div.innerHTML = `${dot} <b>${escapeHtml(s.date)}</b> ${escapeHtml((s.times||[]).join(', '))} · ${escapeHtml(s.video_path?.split(/[\\/]/).pop() || '')} · <i>${escapeHtml((s.caption||'').slice(0,40))}</i> 
      <button class="btn" data-toggle="${s.id}">${s.active ? 'Durdur' : 'Aktifleştir'}</button>
      <button class="btn btn-danger" data-rm="${s.id}">Sil</button>`;
    el.appendChild(div);
  });
  el.querySelectorAll('[data-toggle]').forEach(b => b.addEventListener('click', async () => {
    await api.sched.toggle(currentCategory, b.dataset.toggle);
    await refreshSchedulerList();
  }));
  el.querySelectorAll('[data-rm]').forEach(b => b.addEventListener('click', async () => {
    if (!confirm('Silinsin mi?')) return;
    await api.sched.remove(currentCategory, b.dataset.rm);
    await refreshSchedulerList();
  }));
}
$('pickSchedVideoBtn').addEventListener('click', async () => {
  const p = await api.sched.pickVideo();
  if (p) $('schedVideo').value = p;
});
$('schedAddBtn').addEventListener('click', async () => {
  if (!currentCategory) return alert('Kategori seç.');
  const date = $('schedDate').value.trim();
  const timesRaw = $('schedTimes').value.trim();
  const video = $('schedVideo').value.trim();
  const caption = $('schedCaption').value;
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return alert('Tarih YYYY-MM-DD');
  if (!video) return alert('Video seç.');
  const times = timesRaw.split(/[,\s]+/).filter(Boolean);
  if (times.length === 0) return alert('En az 1 saat (HH:MM) gir.');
  try {
    await api.sched.add(currentCategory, date, times, video, caption);
    logLine('success', `Planlama eklendi: ${date} ${times.join(',')} → ${video.split(/[\\/]/).pop()}`);
    await refreshSchedulerList();
  } catch (e) { alert(e.message); }
});
$('schedStartBtn').addEventListener('click', async () => {
  await api.sched.start();
  await refreshSchedulerStatus();
});
$('schedStopBtn').addEventListener('click', async () => {
  await api.sched.stop();
  await refreshSchedulerStatus();
});

$('refreshProfilesBtn').addEventListener('click', refreshProfiles);
$('scanProfilesBtn').addEventListener('click', async () => {
  if (!currentCategory) return;
  await api.profiles.scan(currentCategory);
  await refreshProfiles();
  logLine('info', 'Disk taraması bitti.');
});
$('filterInput').addEventListener('input', renderProfiles);
$('selectAll').addEventListener('change', (e) => {
  document.querySelectorAll('.row-check').forEach(c => { c.checked = e.target.checked; });
  updateSelectionInfo();
});

// ---- Güncelleme (MSI kurulum) ----
let _updateDownloaded = false;
let _updateAvailable = false;
let _updateAvailableVersion = '';

function setUpdateStatus(text, cls = '') {
  const el = $('updateStatus');
  el.textContent = text;
  el.className = cls ? cls : '';
}

async function refreshAppVersion() {
  try {
    const v = await api.update.getVersion();
    $('appVersion').textContent = `v${v.version}${v.enabled ? '' : ' (dev)'}`;
  } catch (_) {
    $('appVersion').textContent = 'v?';
  }
}

api.update.onStatus(({ event, data }) => {
  if (event === 'checking') setUpdateStatus('Kontrol ediliyor…', 'warn');
  else if (event === 'available') {
    _updateAvailable = true;
    _updateAvailableVersion = data.version || '';
    setUpdateStatus(`Yeni: v${_updateAvailableVersion}`, 'ok');
    $('checkUpdateBtn').textContent = '⬇ İndir';
    logLine('info', `Güncelleme mevcut: v${_updateAvailableVersion}`);
  } else if (event === 'not-available') {
    _updateAvailable = false;
    setUpdateStatus('Güncelsiniz ✓', 'ok');
    $('checkUpdateBtn').textContent = '🔄 Güncelle';
  } else if (event === 'progress') {
    setUpdateStatus(`İndiriliyor ${Math.round(data.percent || 0)}%`, 'warn');
  } else if (event === 'downloaded') {
    _updateDownloaded = true;
    setUpdateStatus('Kuruluma hazır', 'ok');
    $('checkUpdateBtn').textContent = '✅ Kur ve yeniden başlat';
    logLine('success', `Güncelleme indirildi: v${data.version}`);
  } else if (event === 'error') {
    setUpdateStatus('Hata', 'err');
    logLine('error', 'Güncelleme: ' + (data.message || 'bilinmeyen'));
  }
});

$('checkUpdateBtn').addEventListener('click', async () => {
  $('checkUpdateBtn').disabled = true;
  try {
    if (_updateDownloaded) {
      if (!confirm('Güncelleme kurulacak ve uygulama yeniden başlayacak. Devam?')) return;
      await api.update.install();
      return;
    }
    if (_updateAvailable) {
      if (!confirm(`v${_updateAvailableVersion} indirilsin mi?`)) return;
      setUpdateStatus('İndiriliyor…', 'warn');
      await api.update.download();
      return;
    }
    setUpdateStatus('Kontrol…', 'warn');
    const r = await api.update.check();
    if (r.dev) {
      setUpdateStatus('Dev modu', 'warn');
      alert(r.message);
      return;
    }
    if (!r.ok) {
      setUpdateStatus('Kapalı', 'err');
      alert(r.message || 'Güncelleme kullanılamıyor');
    }
  } catch (e) {
    setUpdateStatus('Hata', 'err');
    alert('Güncelleme hatası: ' + e.message);
  } finally {
    $('checkUpdateBtn').disabled = false;
  }
});

// ---- Log ----
function logLine(level, message) {
  const log = $('log');
  const row = document.createElement('div');
  row.className = 'l-' + level;
  const t = new Date().toLocaleTimeString();
  row.textContent = `[${t}] ${message}`;
  log.appendChild(row);
  if ($('autoScroll').checked) log.scrollTop = log.scrollHeight;
}
api.onLog((entry) => {
  logLine(entry.level, `[${entry.operation}] ${entry.message}`);
});
$('clearLogBtn').addEventListener('click', () => { $('log').innerHTML = ''; });

// ---- Ayrı log pencereleri ----
async function refreshLogOps() {
  try {
    const ops = await api.logs.operations();
    const sel = $('logOpSelect');
    sel.innerHTML = '';
    for (const o of ops) {
      const opt = document.createElement('option');
      opt.value = o.id;
      opt.textContent = `${o.title}  (${o.id})`;
      sel.appendChild(opt);
    }
  } catch (_) {}
}
$('openLogWinBtn').addEventListener('click', async () => {
  const op = $('logOpSelect').value;
  if (!op) return;
  try { await api.logs.open(op); logLine('info', `Log penceresi açıldı: ${op}`); }
  catch (e) { logLine('error', 'Log penceresi açılamadı: ' + e.message); }
});
$('closeLogWinBtn').addEventListener('click', async () => {
  const op = $('logOpSelect').value;
  if (!op) return;
  try { await api.logs.close(op); logLine('info', `Log penceresi kapandı: ${op}`); }
  catch (e) { logLine('error', 'Log penceresi kapatılamadı: ' + e.message); }
});

// ---- Migrate ----
$('pickMigrateFileBtn').addEventListener('click', async () => {
  const p = await api.migrate.pickAccountsFile();
  if (p) $('migrateAccountsFile').value = p;
});
$('migrateRunBtn').addEventListener('click', async () => {
  if (!currentCategory) return alert('Kategori seç.');
  const file = $('migrateAccountsFile').value.trim() || null;
  if (!confirm(`[${currentCategory}] kategorisindeki tüm profillere _account_meta.json yazılacak. Devam?`)) return;
  $('migrateRunBtn').disabled = true;
  try {
    const r = await api.migrate.run(currentCategory, file);
    logLine('success', `Migrate — total:${r.total} already:${r.already} hesap.txt:${r.fromHesap} accounts:${r.fromAccounts} missing:${r.missing}`);
    const rep = $('migrateReport');
    rep.innerHTML = '';
    for (const d of r.details.slice(0, 100)) {
      const div = document.createElement('div');
      div.className = (d.status === 'written' ? 'l-success' : (d.status === 'already' ? 'l-info' : 'l-warn'));
      div.textContent = `${d.username}: ${d.status}${d.source ? ' ('+d.source+')' : ''}`;
      rep.appendChild(div);
    }
    if (r.details.length > 100) {
      const div = document.createElement('div');
      div.className = 'muted small';
      div.textContent = `… ${r.details.length - 100} kayıt daha`;
      rep.appendChild(div);
    }
  } catch (e) { logLine('error', 'Migrate hatası: ' + e.message); }
  finally { $('migrateRunBtn').disabled = false; }
});

// ---- Yardımcılar ----
function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function escapeAttr(s) { return escapeHtml(s).replace(/`/g, '&#96;'); }

// ---- Init ----
(async () => {
  try {
    await refreshBaseDir();
    await refreshAppVersion();
    await refreshCategories();
    await refreshSchedulerStatus();
    await refreshSchedulerList();
    await refreshLogOps();
    setInterval(refreshSchedulerStatus, 5000);
  } catch (e) {
    logLine('error', 'Başlangıç hatası: ' + e.message);
  }
})();

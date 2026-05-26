// Toplu profil düzenleme IPC'leri (bio/name/username/nameAndUsername).

const {
  bulkChangeBio, bulkChangeFullName, bulkChangeUsername, bulkChangeNameAndUsername,
} = require('../../instagrapi/bulkProfileEdit');

module.exports = function registerBulkIpc(ipc) {
  ipc.handle('bulk:bio', async (_e, { category, usernames, newBio, batchSize }) => {
    if (!category) throw new Error('Kategori seçilmedi');
    if (!Array.isArray(usernames) || usernames.length === 0) throw new Error('Profil seçilmedi');
    return bulkChangeBio({ category, usernames, newBio: newBio || '', batchSize: Number(batchSize) || 5 });
  });
  ipc.handle('bulk:fullName', async (_e, { category, usernames, newFullName, batchSize }) => {
    if (!category) throw new Error('Kategori seçilmedi');
    if (!Array.isArray(usernames) || usernames.length === 0) throw new Error('Profil seçilmedi');
    if (!newFullName) throw new Error('Yeni tam ad boş olamaz');
    return bulkChangeFullName({ category, usernames, newFullName, batchSize: Number(batchSize) || 5 });
  });
  ipc.handle('bulk:username', async (_e, { category, mapping, batchSize }) => {
    if (!category) throw new Error('Kategori seçilmedi');
    if (!Array.isArray(mapping) || mapping.length === 0) throw new Error('Eşleştirme yok');
    return bulkChangeUsername({ category, mapping, batchSize: Number(batchSize) || 4 });
  });
  // Tek seferde Ad + Username (Account Center modal akışı)
  ipc.handle('bulk:nameAndUsername', async (_e, { category, mapping, batchSize }) => {
    if (!category) throw new Error('Kategori seçilmedi');
    if (!Array.isArray(mapping) || mapping.length === 0) throw new Error('Eşleştirme yok');
    return bulkChangeNameAndUsername({ category, mapping, batchSize: Number(batchSize) || 3 });
  });
};

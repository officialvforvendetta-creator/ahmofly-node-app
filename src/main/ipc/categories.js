const {
  loadCategories,
  ensureDefaultCategory,
  addCategory,
  editCategory,
  deleteCategory,
} = require('../../core/categoryStore');

module.exports = function registerCategoryIpc(ipc) {
  ipc.handle('categories:list', async () => {
    await ensureDefaultCategory();
    return loadCategories();
  });

  ipc.handle('categories:add', async (_e, { name, description }) => {
    if (!name || !String(name).trim()) throw new Error('Kategori adı boş olamaz.');
    return addCategory(String(name).trim(), description || '');
  });

  ipc.handle('categories:edit', async (_e, { oldName, newName, description }) => {
    return editCategory(oldName, newName, description || '');
  });

  ipc.handle('categories:remove', async (_e, { name, deleteFiles }) => {
    return deleteCategory(name, { deleteFiles: deleteFiles !== false });
  });
};

// scheduled_posts.json CRUD — Python sürümüyle aynı dosya formatı.
// Şema (Python'la aynı):
// {
//   "<category>": [
//     {
//       "id": "...",
//       "active": true,
//       "date": "YYYY-MM-DD",
//       "times": ["HH:MM", "HH:MM"],
//       "video_path": "...",
//       "caption": "...",
//       "last_post_time": { "<key>": "YYYY-MM-DD HH:MM" }
//     }
//   ]
// }

const crypto = require('crypto');
const { appPath } = require('../core/paths');
const { readJson, writeJson, updateJson } = require('../core/jsonLock');

const FILE = appPath('scheduled_posts.json');

async function loadAll() {
  return (await readJson(FILE, {})) || {};
}

async function saveAll(data) {
  await writeJson(FILE, data || {});
}

async function listByCategory(category) {
  const all = await loadAll();
  return all[category] || [];
}

async function addSchedule(category, { date, times, videoPath, caption, active = true }) {
  if (!category) throw new Error('Kategori şart');
  if (!videoPath) throw new Error('Video şart');
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error('date YYYY-MM-DD olmalı');
  const cleanTimes = (times || []).filter(t => /^\d{2}:\d{2}$/.test(t));
  if (cleanTimes.length === 0) throw new Error('En az 1 saat (HH:MM) girilmeli');
  const entry = {
    id: crypto.randomUUID(),
    active,
    date,
    times: cleanTimes,
    video_path: videoPath,
    caption: caption || '',
    last_post_time: {},
    created_at: new Date().toISOString(),
  };
  await updateJson(FILE, (cur) => {
    cur = cur || {};
    cur[category] = cur[category] || [];
    cur[category].push(entry);
    return cur;
  }, {});
  return entry;
}

async function toggleSchedule(category, id) {
  await updateJson(FILE, (cur) => {
    const list = cur?.[category] || [];
    for (const s of list) if (s.id === id) { s.active = !s.active; }
    return cur;
  }, {});
}

async function removeSchedule(category, id) {
  await updateJson(FILE, (cur) => {
    if (cur?.[category]) cur[category] = cur[category].filter(s => s.id !== id);
    return cur;
  }, {});
}

async function markFired(category, id, key, stamp) {
  await updateJson(FILE, (cur) => {
    const list = cur?.[category] || [];
    for (const s of list) {
      if (s.id === id) {
        s.last_post_time = s.last_post_time || {};
        s.last_post_time[key] = stamp;
      }
    }
    return cur;
  }, {});
}

module.exports = {
  FILE,
  loadAll,
  saveAll,
  listByCategory,
  addSchedule,
  toggleSchedule,
  removeSchedule,
  markFired,
};

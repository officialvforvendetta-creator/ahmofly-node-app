// Planlama motoru: 30 sn'de bir tüm aktif planlamaları tarar; tarih + saat
// eşleşen ama henüz bu dakikada tetiklenmemiş olanları çalıştırır.
// Python: scheduler_loop + execute_scheduled_post + share_video_scheduled karşılığı.

const path = require('path');
const { loadAll, markFired } = require('./store');
const { loadProfiles } = require('../core/profileStore');
const { loadPositions } = require('../core/videoPositions');
const { uploadVideoForProfile } = require('../browser/videoUpload');
const { runBatched } = require('../concurrency/pool');
const logger = require('../core/logger');

const op = 'scheduler';
let timer = null;
let running = false;

function nowParts(now = new Date()) {
  const pad = n => String(n).padStart(2, '0');
  return {
    date: `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`,
    time: `${pad(now.getHours())}:${pad(now.getMinutes())}`,
    stamp: `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}`,
  };
}

async function executeScheduledPost(category, schedule) {
  logger.info(op, `🚀 [${category}] Planlama tetiklendi — ${path.basename(schedule.video_path)} | "${(schedule.caption || '').slice(0, 60)}"`);
  const profilesMap = await loadProfiles(category);
  const profiles = Object.entries(profilesMap)
    .filter(([, v]) => v && v.status !== 'suspended')
    .map(([username, v]) => ({ username, profile_path: v.profile_path }));
  if (profiles.length === 0) {
    logger.warn(op, `[${category}] Hiç profil yok, planlama atlandı`);
    return;
  }
  const positions = await loadPositions(category);
  const limit = 4; // Python ile uyumlu
  logger.info(op, `[${category}] ${profiles.length} profile paralel:${limit}`);
  const summary = { ok: 0, fail: 0 };
  await runBatched(profiles, limit, async (profile, index) => {
    const pos = positions[index % positions.length];
    const position = Array.isArray(pos) ? { x: pos[0], y: pos[1] } : undefined;
    try {
      const r = await uploadVideoForProfile({
        category, profile,
        videoPath: schedule.video_path,
        description: schedule.caption || '',
        threadIndex: index % positions.length,
        position,
      });
      if (r.ok) summary.ok++; else summary.fail++;
    } catch (e) {
      summary.fail++;
      logger.error(op, `[${profile.username}] ${e.message}`);
    }
  });
  logger.info(op, `[${category}] Planlama bitti — ok:${summary.ok} fail:${summary.fail}`);
}

async function tick() {
  if (!running) return;
  try {
    const now = new Date();
    const { date, time, stamp } = nowParts(now);
    const all = await loadAll();
    for (const [category, schedules] of Object.entries(all)) {
      for (const schedule of schedules) {
        if (!schedule.active) continue;
        if (schedule.date !== date) continue;
        if (!schedule.times || !schedule.times.includes(time)) continue;
        const key = `${category}_${date}_${time}`;
        const last = schedule.last_post_time?.[key];
        if (last === stamp) continue;
        // Tetikle (fire-and-forget — engine bloklanmasın)
        markFired(category, schedule.id, key, stamp).catch(() => {});
        executeScheduledPost(category, schedule).catch(e => logger.error(op, `Execute fail: ${e.message}`));
      }
    }
  } catch (e) {
    logger.error(op, `Tick hatası: ${e.message}`);
  }
}

function start() {
  if (running) return false;
  running = true;
  logger.info(op, '✅ Otomatik planlama motoru başlatıldı (30s döngü)');
  timer = setInterval(tick, 30_000);
  tick().catch(() => {});
  return true;
}

function stop() {
  if (!running) return false;
  running = false;
  if (timer) clearInterval(timer);
  timer = null;
  logger.info(op, '⏹ Otomatik planlama motoru durduruldu');
  return true;
}

function isRunning() { return running; }

module.exports = { start, stop, isRunning, executeScheduledPost };

// Paralel video paylaşımı için tarayıcı pencere konumları.
// instagram_gui.py: load_video_positions / save_video_positions / update_video_position

const { readJson, writeJson, updateJson } = require('./jsonLock');
const { categoryVideoPositionsFile } = require('./categoryStore');

const DEFAULT_POSITIONS = [
  [35, 26],
  [480, 0],
  [960, 0],
  [1440, 0],
];

async function loadPositions(category) {
  const data = await readJson(categoryVideoPositionsFile(category), null);
  if (!Array.isArray(data) || data.length === 0) return DEFAULT_POSITIONS.slice();
  return data;
}

async function savePositions(category, positions) {
  await writeJson(categoryVideoPositionsFile(category), positions);
}

async function updatePosition(category, threadIndex, x, y) {
  await updateJson(categoryVideoPositionsFile(category), (current) => {
    const arr = Array.isArray(current) && current.length ? current.slice() : DEFAULT_POSITIONS.slice();
    while (arr.length <= threadIndex) arr.push([0, 0]);
    arr[threadIndex] = [x, y];
    return arr;
  }, DEFAULT_POSITIONS.slice());
}

module.exports = { loadPositions, savePositions, updatePosition, DEFAULT_POSITIONS };

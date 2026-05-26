// Sorunlu hesap log dosyalarına yazıcı.
// instagram_gui.py: write_to_problematic_file, write_to_file, save_deleted_account_to_file

const fsp = require('fs').promises;
const path = require('path');
const {
  categoryProblemDir,
  categoryProblemFile,
  categoryProblemInstagrapiFile,
} = require('./categoryStore');
const { ensureDir } = require('./paths');

function ts() {
  const d = new Date();
  const pad = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

async function appendLine(file, line) {
  ensureDir(path.dirname(file));
  await fsp.appendFile(file, line.endsWith('\n') ? line : line + '\n', 'utf8');
}

async function writeProblem(category, accountLine, reason) {
  const file = categoryProblemFile(category);
  await appendLine(file, `${accountLine} | Sebep: ${reason} | Zaman: ${ts()}`);
}

async function writeInstagrapiProblem(category, accountLine) {
  const file = categoryProblemInstagrapiFile(category);
  await appendLine(file, accountLine);
}

async function writeRawToCategoryFile(category, filename, content) {
  const file = path.join(categoryProblemDir(category), filename);
  await appendLine(file, content);
}

module.exports = { writeProblem, writeInstagrapiProblem, writeRawToCategoryFile };

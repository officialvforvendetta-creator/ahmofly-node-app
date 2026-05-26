// p-limit ile basit batch koşturucu. Python ThreadPoolExecutor muadili.
// Not: p-limit v3 CommonJS; v4+ ESM. package.json'da v3 sabitlenmiş.

const pLimit = require('p-limit');

async function runBatched(items, limit, worker) {
  const lim = pLimit(Math.max(1, limit));
  return Promise.all(items.map((item, index) => lim(() => worker(item, index))));
}

module.exports = { runBatched };

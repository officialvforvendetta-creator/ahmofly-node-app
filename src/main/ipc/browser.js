const { readAccountsFile, parseAccountLine } = require('../../core/accountFile');
const { createProfileForAccount } = require('../../browser/createProfile');
const { runBatched } = require('../../concurrency/pool');
const logger = require('../../core/logger');

module.exports = function registerBrowserIpc(ipc) {
  ipc.handle('browser:createProfileForAccount', async (_e, { category, accountLine }) => {
    const account = parseAccountLine(accountLine);
    if (!account || account.error) {
      return { ok: false, error: account?.error || 'Geçersiz hesap satırı' };
    }
    return createProfileForAccount({ category, account, operation: 'account-create' });
  });

  ipc.handle('browser:createProfilesFromFile', async (_e, { category, filePath, batchSize, reelsCheckVideoPath }) => {
    const accounts = (await readAccountsFile(filePath)).filter(a => a && !a.error && a.username);
    // Python: 6 paralel max (480x540 × 6 = ekran tamamı)
    const limit = Math.max(1, Math.min(Number(batchSize) || 6, 6));
    logger.info('account-create', `Toplam hesap: ${accounts.length}, paralel: ${limit}, kategori: ${category}${reelsCheckVideoPath ? ', Reels kontrol AÇIK' : ''}`);

    const results = await runBatched(accounts, limit, async (account, index) => {
      const threadIndex = index % limit;
      logger.info('account-create', `(${index + 1}/${accounts.length}) ${account.username} başlatılıyor (tile #${threadIndex})`);
      return createProfileForAccount({
        category, account, threadIndex,
        operation: 'account-create',
        reelsCheckVideoPath: reelsCheckVideoPath || null,
      });
    });

    const summary = results.reduce((acc, r) => {
      acc.total++;
      if (r.ok) acc.success++;
      else if (r.status === 'suspended') acc.suspended++;
      else if (r.status === '2fa_failed') acc.twofa++;
      else acc.failed++;
      return acc;
    }, { total: 0, success: 0, suspended: 0, twofa: 0, failed: 0 });
    logger.info('account-create', `Bitti — başarılı: ${summary.success}, suspended: ${summary.suspended}, 2FA sorun: ${summary.twofa}, başarısız: ${summary.failed}`);
    return { ok: true, summary, results };
  });
};

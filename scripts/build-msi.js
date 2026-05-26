#!/usr/bin/env node
/**
 * MSI + güncelleme manifesti üretir.
 * Kullanım: node scripts/build-msi.js
 * Çıktı: dist/AhmoFly-X.Y.Z.msi + dist/latest.yml
 *
 * Güncelleme sunucusuna dist/latest.yml ve dist/*.msi dosyalarını yükleyin.
 */
const { execSync } = require('child_process');
const path = require('path');

const root = path.resolve(__dirname, '..');
console.log('📦 AhmoFly MSI build başlıyor...\n');

execSync('npx electron-builder --win msi --publish never', {
  cwd: root,
  stdio: 'inherit',
  env: { ...process.env },
});

console.log('\n✅ Bitti. dist/ klasöründeki .msi dosyasını dağıtın.');
console.log('   Güncelleme için aynı klasördeki latest.yml + .msi dosyalarını sunucuya yükleyin.');

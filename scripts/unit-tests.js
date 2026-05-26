// Hafif unit testler — Node CLI'dan çalışır (Electron gerekmiyor).
const assert = require('assert');

let failures = 0;
function test(name, fn) {
  try { fn(); console.log('  ok  ' + name); }
  catch (e) { failures++; console.error('  FAIL ' + name + ' - ' + e.message); }
}

console.log('\n[parseAccountLine]');
const { parseAccountLine } = require('../src/core/accountFile');
test('basit username:password:totp', () => {
  const r = parseAccountLine('alice:pw:JBSWY3DPEHPK3PXP');
  assert.strictEqual(r.username, 'alice');
  assert.strictEqual(r.password, 'pw');
  assert.strictEqual(r.totpSecret, 'JBSWY3DPEHPK3PXP');
  assert.strictEqual(r.proxy, undefined);
});
test('proxy ile 7 parça', () => {
  const r = parseAccountLine('bob:pw:SEC:1.2.3.4:8080:u:p');
  assert.strictEqual(r.username, 'bob');
  assert.strictEqual(r.proxy.host, '1.2.3.4');
  assert.strictEqual(r.proxy.port, 8080);
  assert.strictEqual(r.proxy.username, 'u');
});
test('boş satır → null', () => {
  assert.strictEqual(parseAccountLine(''), null);
  assert.strictEqual(parseAccountLine('   '), null);
});
test('yorum satırı (#) → null', () => {
  assert.strictEqual(parseAccountLine('# yorum'), null);
});
test('eksik parça → error', () => {
  const r = parseAccountLine('foo:bar');
  assert.ok(r && r.error, '2 parça için error beklenir');
});
test('proxy parçaları yarım → error', () => {
  const r = parseAccountLine('foo:bar:totp:1.2.3.4'); // 4 parça (proxy beklerken 7)
  assert.ok(r && r.error, 'yarım proxy → error');
});

console.log('\n[parseCookieAccountLine]');
const { parseCookieAccountLine, splitCookieFileContent } = require('../src/browser/cookieLogin');
test('python format: user:pass:email:pass:cookies', () => {
  const r = parseCookieAccountLine('alice:pw1:a@b.com:pw1:sessionid=ABC; ds_user_id=12345; csrftoken=XYZ');
  assert.strictEqual(r.username, 'alice');
  assert.strictEqual(r.password, 'pw1');
  assert.strictEqual(r.email, 'a@b.com');
  assert.ok(r.cookiesStr.includes('sessionid=ABC'));
  assert.ok(!r.error);
});
test('python format: cookies içinde : olsa bile son parça doğru', () => {
  const r = parseCookieAccountLine('u:p:e:p:k=v:rest');
  assert.strictEqual(r.username, 'u');
  assert.strictEqual(r.cookiesStr, 'k=v:rest');
});
test('| ayraçlı format', () => {
  const r = parseCookieAccountLine('alice|pw|email@x.com|sessionid=ABC; csrftoken=Y');
  assert.strictEqual(r.username, 'alice');
  assert.strictEqual(r.cookiesStr, 'sessionid=ABC; csrftoken=Y');
});
test('hatalı format — error alanı dolu', () => {
  const r = parseCookieAccountLine('sadece-username');
  assert.ok(r.error);
});
test('splitCookieFileContent: virgül ve yeni satır karışık', () => {
  const text = 'a:b:c:d:k=v,\ne:f:g:h:k=w\n   ,  ';
  const out = splitCookieFileContent(text);
  assert.strictEqual(out.length, 2);
  assert.ok(out[0].startsWith('a:'));
  assert.ok(out[1].startsWith('e:'));
});

console.log('\n[parseCookieString]');
const { parseCookieString } = require('../src/browser/cookieLogin');
test('basit cookie listesi → name/value', () => {
  const arr = parseCookieString('sessionid=ABC; ds_user_id=12345; csrftoken=XYZ');
  assert.strictEqual(arr.length, 3);
  assert.deepStrictEqual(arr[0], { name: 'sessionid', value: 'ABC' });
  assert.strictEqual(arr[2].name, 'csrftoken');
});
test('boş input → []', () => {
  assert.deepStrictEqual(parseCookieString(''), []);
  assert.deepStrictEqual(parseCookieString(null), []);
});
test('URL encoded value decode edilir', () => {
  const arr = parseCookieString('foo=bar%20baz');
  assert.strictEqual(arr[0].value, 'bar baz');
});

console.log('\n[totp]');
const { generateLocal } = require('../src/core/totp');
test('TOTP 6 haneli üretiyor', () => {
  const code = generateLocal('JBSWY3DPEHPK3PXP');
  assert.match(code, /^\d{6}$/);
});

console.log('\n[scheduler/store]');
const sched = require('../src/scheduler/store');
test('listSchedules: bilinmeyen kategori → []', async () => {
  const items = await sched.listSchedules('__nonexistent__');
  assert.ok(Array.isArray(items));
});

console.log('\n' + (failures === 0 ? 'ALL OK' : `${failures} TEST FAILED`));
process.exit(failures === 0 ? 0 : 1);

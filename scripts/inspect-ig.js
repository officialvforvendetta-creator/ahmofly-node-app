// instagram-private-api'nin export ettiği isimleri ve client metotlarını doğrula.
const ig = require('instagram-private-api');
console.log('--- Top-level exports (errors / classes we need) ---');
[
  'IgApiClient', 'IgLoginTwoFactorRequiredError', 'IgLoginBadPasswordError',
  'IgCheckpointError', 'IgChallengeRequiredError', 'IgLoginInvalidUserError',
].forEach(name => console.log(name, '=>', typeof ig[name]));

const client = new ig.IgApiClient();
console.log('\n--- account methods ---');
const acc = Object.getPrototypeOf(client.account);
console.log(Object.getOwnPropertyNames(acc).sort().join('\n'));

console.log('\n--- request top-level methods ---');
console.log('typeof client.request.send:', typeof client.request.send);
console.log('typeof client.request.sign:', typeof client.request.sign);
console.log('typeof client.state.serialize:', typeof client.state.serialize);
console.log('typeof client.state.deserialize:', typeof client.state.deserialize);
console.log('typeof client.state.generateDevice:', typeof client.state.generateDevice);
console.log('typeof client.simulate.preLoginFlow:', typeof client.simulate.preLoginFlow);
console.log('typeof client.simulate.postLoginFlow:', typeof client.simulate.postLoginFlow);

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { NmsConnect, requestOptions } = require('../dist/nodes/NmsConnect/NmsConnect.node.js');
const { NmsConnectApi } = require('../dist/credentials/NmsConnectApi.credentials.js');
const base = 'https://nms-connect-api.berry-owl-2690.chatgpt.site';
const id = '00000000-0000-4000-8000-000000000001';
const input = { source: 'demo', eventType: 'delivery.created', reference: 'TEST-1', payload: '{"demo":true}', idempotencyKey: 'demo-event-1', after: 0, limit: 10, operationId: id, eventId: id, expectedVersion: 1, status: 'confirmed', reason: '' };
const get = (name) => input[name];
test('all seven request paths and verbs', () => {
  const expected = { create: ['POST', '/v1/events'], list: ['GET', '/v1/events'], get: ['GET', '/v1/operations/' + id], history: ['GET', '/v1/operations/' + id + '/history'], transition: ['POST', '/v1/operations/' + id + '/transitions'], verify: ['POST', '/v1/events/' + id + '/verify'], usage: ['GET', '/v1/usage'] };
  for (const [operation, [method, route]] of Object.entries(expected)) {
    const options = requestOptions(operation, get);
    assert.equal(options.method, method);
    assert.equal(options.url, base + route);
    assert.equal(options.disableFollowRedirect, true);
    assert.equal(options.headers['Idempotency-Key'], ['create', 'transition'].includes(operation) ? 'demo-event-1' : undefined);
  }
});
test('create payload, pagination, transition expected version', () => {
  assert.deepEqual(requestOptions('create', get).body, { source: 'demo', type: 'delivery.created', reference: 'TEST-1', payload: { demo: true } });
  assert.deepEqual(requestOptions('list', get).qs, { after: 0, limit: 10 });
  assert.deepEqual(requestOptions('transition', get).body, { status: 'confirmed', expected_version: 1, payload: { demo: true } });
});
test('reject invalid id, missing idempotency key, invalid JSON and missing failure reason', () => {
  assert.throws(() => requestOptions('get', () => 'https://example.test'));
  assert.throws(() => requestOptions('create', name => name === 'idempotencyKey' ? '' : get(name)));
  assert.throws(() => requestOptions('verify', name => name === 'payload' ? '{invalid' : get(name)));
  assert.throws(() => requestOptions('transition', name => name === 'status' ? 'failed' : get(name)));
});
test('credentials use a password field and dedicated usage route', () => {
  const credential = new NmsConnectApi();
  assert.equal(credential.properties[0].typeOptions.password, true);
  assert.equal(credential.test.request.url, '/v1/usage');
  assert.match(credential.authenticate.properties.headers.Authorization, /credentials.apiKey/);
});
test('node execution preserves per-item pairing and uses authenticated helper', async () => {
  const requests = [];
  const ctx = {
    getInputData: () => [{json:{}}, {json:{}}],
    getNodeParameter: (name, i) => name === 'operation' ? 'create' : name === 'idempotencyKey' ? 'id-' + i : get(name),
    helpers: { async httpRequestWithAuthentication(credential, options) {
      assert.equal(credential, 'nmsConnectApi');
      requests.push(options);
      return { event: { status: 'accepted' } };
    }},
    continueOnFail: () => false,
  };
  const result = await new NmsConnect().execute.call(ctx);
  assert.equal(result[0].length, 2);
  assert.deepEqual(result[0].map(x=>x.pairedItem.item), [0,1]);
  assert.equal(requests[1].headers['Idempotency-Key'], 'id-1');
});

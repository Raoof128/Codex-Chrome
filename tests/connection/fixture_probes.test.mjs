import assert from 'node:assert/strict';
import test from 'node:test';
import { closeAttempt } from '../../spikes/connection/smoke.mjs';

test('a failed driver close still retires the fixture without exposing raw errors', async () => {
  const order = [];
  const client = { async close() { order.push('driver'); throw Error('private details'); } };
  const fixture = { async stop() { order.push('fixture'); } };
  assert.equal(await closeAttempt(client, fixture), 'Unconfirmed shutdown of driver');
  assert.deepEqual(order, ['driver', 'fixture']);
});

test('fixture retirement reports both failures and allows partial initialization', async () => {
  const fail = async () => { throw Error('private details'); };
  assert.equal(await closeAttempt({ close: fail }, { stop: fail }), 'Unconfirmed shutdown of driver and fixture');
  assert.equal(await closeAttempt(null, { stop: fail }), 'Unconfirmed shutdown of fixture');
  assert.equal(await closeAttempt(null, null), null);
  assert.equal(await closeAttempt({ close: async () => {} }, { stop: async () => {} }), null);
});

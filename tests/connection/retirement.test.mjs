import assert from 'node:assert/strict';
import test from 'node:test';
import { RetirementSlot } from '../../spikes/connection/retirement-slot.mjs';

test('pending read and post-timeout quarantine both reject another dispatch', async () => {
  const slot = new RetirementSlot();
  let calls = 0, rejectPending;
  const pending = slot.read(() => new Promise((_resolve, reject) => {
    calls++;
    rejectPending = reject;
  }));
  await assert.rejects(slot.read(() => ++calls), /Slot unavailable/);
  await assert.rejects(slot.retire(async () => true), /Retirement unavailable/);
  rejectPending(new Error('Timeout'));
  await assert.rejects(pending, /Timeout/);
  await assert.rejects(slot.read(() => ++calls), /Slot unavailable/);
  assert.equal(calls, 1);
});

test('unconfirmed exit leaves the old generation fenced', async () => {
  const slot = new RetirementSlot();
  await assert.rejects(slot.retire(async () => false), /Exit unconfirmed/);
  assert.equal(slot.phase, 'quarantined');
  await assert.rejects(slot.read(() => assert.fail()), /Slot unavailable/);
  await assert.rejects(slot.retire(async () => { throw new Error('Observer unavailable'); }));
  assert.equal(slot.phase, 'quarantined');
  await slot.retire(async () => true);
  assert.equal(slot.phase, 'retired');
  await assert.rejects(slot.read(() => assert.fail()), /Slot unavailable/);
});

test('retirement fences pending confirmation and remains final', async () => {
  const slot = new RetirementSlot();
  let confirm;
  const pending = slot.retire(() => new Promise(resolve => { confirm = resolve; }));
  await assert.rejects(slot.read(() => assert.fail()), /Slot unavailable/);
  await assert.rejects(slot.retire(async () => true), /Retirement unavailable/);
  confirm(true);
  await pending;
  assert.equal(slot.phase, 'retired');
  await assert.rejects(slot.read(() => assert.fail()), /Slot unavailable/);
});

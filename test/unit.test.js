'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { computeStatus } = require('../server/status');
const { validateNewTicket, validateMachine, parseId } = require('../server/validation');

test('computeStatus: band 145–175 (margin 3 °C)', () => {
  assert.equal(computeStatus(160, 145, 175), 'normal');
  assert.equal(computeStatus(148, 145, 175), 'normal');      // exactly min + margin
  assert.equal(computeStatus(147.9, 145, 175), 'warning');
  assert.equal(computeStatus(172.4, 145, 175), 'warning');
  assert.equal(computeStatus(175, 145, 175), 'warning');     // limits are still inside the band
  assert.equal(computeStatus(175.1, 145, 175), 'out_of_range');
  assert.equal(computeStatus(144.9, 145, 175), 'out_of_range');
  assert.equal(computeStatus(null, 145, 175), 'no_data');
});

test('validateNewTicket accepts a valid request and trims the description', () => {
  const { errors, value } = validateNewTicket({ machineId: 1, faultType: 'overheating', priority: 'high', description: '   Too hot near zone 2   ', observedTempC: '181.5' });
  assert.deepEqual(errors, {});
  assert.equal(value.description, 'Too hot near zone 2');
  assert.equal(value.observedTempC, 181.5);
});

test('validateNewTicket reports every invalid field', () => {
  const { errors } = validateNewTicket({ machineId: 'abc', faultType: 'fire', priority: 'urgent', description: ' short ', observedTempC: 401 });
  assert.deepEqual(Object.keys(errors).sort(), ['description', 'faultType', 'machineId', 'observedTempC', 'priority']);
});

test('validateNewTicket: description length counts after trimming; 500 max', () => {
  assert.ok(validateNewTicket({ machineId: 1, faultType: 'other', priority: 'low', description: `   ${'a'.repeat(9)}   ` }).errors.description);
  assert.equal(validateNewTicket({ machineId: 1, faultType: 'other', priority: 'low', description: 'a'.repeat(500) }).errors.description, undefined);
  assert.ok(validateNewTicket({ machineId: 1, faultType: 'other', priority: 'low', description: 'a'.repeat(501) }).errors.description);
});

test('validateNewTicket rejects non-numeric temperature strings', () => {
  assert.ok(validateNewTicket({ machineId: 1, faultType: 'other', priority: 'low', description: 'long enough text', observedTempC: '12abc' }).errors.observedTempC);
});

test('validateMachine requires min < max', () => {
  assert.ok(validateMachine({ name: 'X1', type: 'heating', minTempC: 100, maxTempC: 100 }).errors.maxTempC);
  assert.deepEqual(validateMachine({ name: 'X1', type: 'heating', minTempC: 100, maxTempC: 120 }).errors, {});
});

test('parseId only accepts positive integers', () => {
  assert.equal(parseId('12'), 12);
  for (const bad of ['0', '-1', '1.5', 'abc', '1;DROP TABLE tickets', '']) assert.equal(parseId(bad), null);
});

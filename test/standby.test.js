'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
const { IDS } = require('../lib/protocol');

const originalLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === 'homey') return { Device: class {} };
  return originalLoad.call(this, request, parent, isMain);
};
let RemkoDevice;
try { RemkoDevice = require('../drivers/remko/device'); }
finally { Module._load = originalLoad; }

function device(initialMode, lastActiveMode) {
  const instance = new RemkoDevice();
  const store = { lastActiveMode };
  const caps = {};
  const writes = [];
  instance.connection = {
    values: { [IDS.mode]: initialMode.toString(16).padStart(2, '0').toUpperCase() },
    write: async (id, value) => {
      writes.push([id, value]);
      instance.connection.values[id] = value;
    },
  };
  instance.getStoreValue = key => store[key];
  instance.setStoreValue = async (key, value) => { store[key] = value; };
  instance.getCapabilityValue = key => caps[key];
  instance.setCapabilityValue = async (key, value) => { caps[key] = value; };
  instance.restoreExpiredBoost = async () => {};
  instance.restoreScheduledHygiene = async () => {};
  return { instance, store, caps, writes };
}

test('standby uses controller mode 3 and restores the last active mode', async () => {
  const { instance, store, caps, writes } = device(4);
  await instance.updateFromValues(instance.connection.values);
  assert.equal(store.lastActiveMode, 'cool');
  assert.equal(caps.onoff, true);
  assert.equal(caps.current_climate_mode, 'cool');
  await instance.setStandby({ standby: 'on' });
  await instance.updateFromValues(instance.connection.values);
  assert.equal(caps.thermostat_mode, 'cool');
  assert.equal(caps.onoff, false);
  assert.equal(caps.current_climate_mode, 'standby');
  await instance.setStandby({ standby: 'off' });
  assert.deepEqual(writes, [[IDS.mode, '03'], [IDS.mode, '04']]);
});

test('leaving standby defaults to automatic when no previous mode is known', async () => {
  const { instance, writes } = device(3);
  await instance.setStandby({ standby: 'off' });
  assert.deepEqual(writes, [[IDS.mode, '01']]);
});

test('standby switch does not rewrite an unchanged mode', async () => {
  const { instance, writes } = device(3, 'heat');
  await instance.setStandby({ standby: 'on' });
  assert.deepEqual(writes, []);
  await assert.rejects(instance.setStandby({ standby: 'invalid' }), RangeError);
});

test('mode picker excludes standby and selecting a mode wakes the controller', async () => {
  const { instance, caps, writes } = device(3, 'heat');
  await instance.updateFromValues(instance.connection.values);
  assert.equal(caps.thermostat_mode, 'heat');
  assert.equal(caps.onoff, false);
  await assert.rejects(instance.setClimateMode({ mode: 'off' }), RangeError);
  await instance.setClimateMode({ mode: 'cool' });
  await instance.updateFromValues(instance.connection.values);
  assert.deepEqual(writes, [[IDS.mode, '04']]);
  assert.equal(caps.thermostat_mode, 'cool');
  assert.equal(caps.onoff, true);
  assert.equal(caps.current_climate_mode, 'cool');
});

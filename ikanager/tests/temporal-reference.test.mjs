import { test } from 'node:test';
import assert from 'node:assert/strict';
import { simulateStock } from '../src/temporal.mjs';

// Oráculo independiente para escenarios pequeños. Un paso por segundo, con
// saldos expresados en 1/3600 de unidad y tasas enteras. Este bucle no forma
// parte del motor. El contraste también comprueba qué ocurrió antes del final.
function reference(initial, production, consumption, capacity, adjustments, end) {
  let x = initial * 3600, net = production - consumption;
  let lost = 0, missing = 0, empty = null, full = null;
  const limit = capacity * 3600;
  function check(t) {
    if (x === 0) empty ??= t;
    if (x === limit) full ??= t;
  }
  check(0);
  for (let t = 1; t <= end; t++) {
    x += net;
    if (x > limit) {
      lost += x - limit;
      x = limit;
    }
    if (x < 0) {
      missing -= x;
      x = 0;
    }
    check(t);
    const step = adjustments.get(t);
    if (!step) continue;
    if (step.kind === 'conditions') net = step.productionPerHour - step.consumptionPerHour;
    else {
      x += 3600 * (step.kind === 'import' ? step.units : -step.units);
      if (x > limit) return {status: 'insufficient_space'};
      if (x < 0) return {status: 'insufficient_stock'};
    }
    check(t);
  }
  return {status: 'estimated', x, lost, missing, empty, full};
}

test('1.080 escenarios frente a una segunda implementación que avanza segundo a segundo', context => {
  const key = {worldId: 'w', accountId: 'a', cityId: 'c', resource: 'wine'};
  const at = s => new Date(Date.UTC(2026, 0, 1) + s*1000).toISOString().replace('.000Z', 'Z');
  const end = 901;
  const counts = {estimated: 0, insufficient_space: 0, insufficient_stock: 0};
  for (const units of [0, 1, 5, 10, 19, 20]) {
    for (const productionPerHour of [0, 5, 60, 120, 361]) {
      for (const consumptionPerHour of [0, 7, 60, 100]) {
        for (const incoming of [0, 1, 8]) {
          for (const outgoing of [0, 1, 8]) {
            const capacity = 20;
            const steps = new Map();
            if (incoming) steps.set(179, {kind: 'import', units: incoming});
            steps.set(437, {kind: 'conditions', capacity,
              productionPerHour: consumptionPerHour, consumptionPerHour: productionPerHour});
            if (outgoing) steps.set(709, {kind: 'export', units: outgoing});
            const expected = reference(units, productionPerHour, consumptionPerHour, capacity, steps, end);
            const actual = simulateStock({
              reading: {...key, readingId: 'L1', observedAt: at(0), recordedAt: at(0), units},
              knownAt: at(end), targetAt: at(end), maxAgeMinutes: 16,
              productionPerHour, consumptionPerHour, capacity,
              changes: [...steps].map(([t, step]) => ({...key, ...step, id: String(t),
                state: 'confirmed', at: at(t), recordedAt: at(t)}))
            });
            assert.equal(actual.status, expected.status);
            counts[actual.status]++;
            if (actual.status !== 'estimated') {
              assert.ok(!Object.hasOwn(actual, 'estimatedUnits'));
              continue;
            }
            assert.equal(actual.wholeUnits, Math.floor(expected.x / 3600));
            assert.ok(Math.abs(actual.estimatedUnits - expected.x / 3600) < 1e-10);
            assert.ok(Math.abs(actual.overflow - expected.lost / 3600) < 1e-10);
            assert.ok(Math.abs(actual.unmet - expected.missing / 3600) < 1e-10);
            assert.equal(actual.firstEmptyAt, expected.empty == null ? null : at(expected.empty));
            assert.equal(actual.firstFullAt, expected.full == null ? null : at(expected.full));
          }
        }
      }
    }
  }
  context.diagnostic(JSON.stringify(counts));
  assert.equal(Object.values(counts).reduce((a,b) => a+b, 0), 1080);
  assert.ok(Object.values(counts).every(n => n > 0));
});

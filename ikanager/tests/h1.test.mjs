import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openLedger } from '../src/store.mjs';
import { city, reading, scenario } from '../examples/city.mjs';

function setup(t) {
  const db = openLedger(':memory:');
  t.after(() => db.close());
  db.saveCity(city);
  db.record(city, reading);
  return db;
}

test('la ciudad conserva su identidad al cambiar de nombre', t => {
  const db = setup(t);
  db.saveCity({ ...city, name: 'Puerto Norte' });
  assert.deepEqual({ ...db.summary(city) }, { name: 'Puerto Norte', readings: 1, forecasts: 0 });
});

test('dos cuentas, mundos o ciudades con el mismo evento están aislados', t => {
  const db = setup(t);
  for (const field of ['accountId', 'worldId', 'cityId']) {
    const other = { ...city, [field]: 'otra' };
    assert.throws(() => db.record(other, reading), /FOREIGN KEY/);
    db.saveCity(other);
    db.record(other, { ...reading, units: 15 });
    assert.equal(db.latest(other, scenario.knownAt).reading.units, 15);
  }
  assert.equal(db.latest(city, scenario.knownAt).reading.units, 240);
});

test('reimportar conserva la primera recepción y una sola lectura', t => {
  const db = setup(t);
  const result = db.record(city, { ...reading, recordedAt: '2026-12-28T09:07:00Z' });
  assert.equal(result.inserted, false);
  assert.equal(result.reading.recorded_at, reading.recordedAt);
  assert.equal(db.summary(city).readings, 1);
});

test('reutilizar un identificador con datos distintos no sobrescribe el original', t => {
  const db = setup(t);
  assert.throws(() => db.record(city, { ...reading, units: 200 }), /datos diferentes/);
  assert.throws(() => db.record(city, { ...reading, observedAt: '2026-12-28T08:59:59Z' }), /datos diferentes/);
  assert.equal(db.latest(city, scenario.knownAt).reading.units, 240);
});

test('un dato antiguo que llega tarde enriquece el historial sin desplazar el último saldo', t => {
  const db = setup(t);
  db.record(city, { ...reading, eventId: 'L2', units: 300,
    observedAt: '2026-12-28T08:00:00Z', recordedAt: '2026-12-28T09:10:00Z' });
  assert.equal(db.latest(city, '2026-12-28T09:10:00Z').reading.units, 240);
  assert.equal(db.summary(city).readings, 2);
});

test('reconstruir una decisión excluye lo que aún no se había recibido', t => {
  const db = setup(t);
  db.record(city, { ...reading, eventId: 'L2', units: 230,
    observedAt: '2026-12-28T09:01:00Z', recordedAt: '2026-12-28T09:10:00Z' });
  assert.equal(db.latest(city, '2026-12-28T09:01:00Z').status, 'no_reading');
  assert.equal(db.latest(city, scenario.knownAt).reading.units, 240);
  assert.equal(db.latest(city, '2026-12-28T09:10:00Z').reading.units, 230);
});

test('dos saldos incompatibles en el mismo instante impiden estimar', t => {
  const db = setup(t);
  db.record(city, { ...reading, source: 'segunda_fuente', units: 239 });
  const result = db.forecast(city, scenario);
  assert.equal(result.status, 'conflict');
  assert.equal(result.readingIds.length, 2);
  assert.equal(db.summary(city).forecasts, 0);
});

test('240 observadas, 120 estimadas, sin restar dos minutos de registro', t => {
  const db = setup(t);
  const { reading: r, projection: f } = db.forecast(city, scenario);
  assert.equal(f.reading_id, r.reading_id);
  assert.equal(f.estimated_units, 120);
  assert.equal(db.forecast(city, scenario).projection.forecast_id, f.forecast_id);
  assert.equal(db.summary(city).forecasts, 1);
  assert.equal(db.latest(city, scenario.targetAt).reading.units, 240);
});

test('consumo ausente, nulo y cero tienen el tratamiento previsto', t => {
  const db = setup(t);
  for (const netUsePerHour of [undefined, null]) {
    assert.equal(db.forecast(city, { ...scenario, netUsePerHour }).status, 'missing_rate');
  }
  assert.equal(db.summary(city).forecasts, 0);
  assert.equal(db.forecast(city, { ...scenario, netUsePerHour: 0 }).projection.estimated_units, 240);
});

test('la previsión admite tasas fraccionarias y limita el saldo a cero', t => {
  const db = setup(t);
  assert.equal(db.forecast(city, { ...scenario, netUsePerHour: 0.25 }).projection.estimated_units, 239.5);
  assert.equal(db.forecast(city, { ...scenario, netUsePerHour: 200 }).projection.estimated_units, 0);
});

test('la vigencia depende de cuándo se decide, no del horizonte proyectado', t => {
  const db = setup(t);
  assert.equal(db.forecast(city, { ...scenario, knownAt: '2026-12-28T09:30:01Z' }).status, 'stale');
  assert.equal(db.summary(city).forecasts, 0);
  assert.equal(db.forecast(city, { ...scenario, knownAt: '2026-12-28T09:30:00Z' }).status, 'estimated');
});

test('unidades, fechas, identificadores y tasas inválidas se rechazan', t => {
  const db = setup(t);
  for (const patch of [{ units: -1 }, { units: '240' }, { units: 1.5 }, { source: ' ' },
    { observedAt: '2026-02-30T09:00:00Z' }, { observedAt: '2026-12-28T09:00:00' },
    { recordedAt: '2026-12-28T08:50:00Z' }]) {
    assert.throws(() => db.record(city, { ...reading, ...patch }));
  }
  for (const patch of [{ netUsePerHour: -60 }, { netUsePerHour: NaN }, { netUsePerHour: '60' },
    { maxAgeMinutes: -1 }, { targetAt: '2026-12-28T08:00:00Z' }]) {
    assert.throws(() => db.forecast(city, { ...scenario, ...patch }));
  }
  assert.equal(db.summary(city).readings, 1);
  assert.equal(db.summary(city).forecasts, 0);
});

test('otro proceso recupera de disco los datos, el cambio de nombre y el cálculo original', t => {
  const dir = mkdtempSync(join(tmpdir(), 'ikanager-h1-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, 'ledger.sqlite');
  const first = openLedger(path);
  first.saveCity(city);
  first.record(city, reading);
  const original = first.forecast(city, scenario);
  first.saveCity({ ...city, name: 'Puerto Norte' });
  first.close();

  const script = `
    import { openLedger } from '${new URL('../src/store.mjs', import.meta.url)}';
    import { city, reading, scenario } from '${new URL('../examples/city.mjs', import.meta.url)}';
    const db = openLedger(process.argv[1]);
    const before = db.summary(city);
    const retry = db.record(city, reading);
    const result = db.forecast(city, scenario);
    console.log(JSON.stringify({ before, retry, result, after: db.summary(city) }));
    db.close();`;
  const recovered = JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', script, path],
    { encoding: 'utf8' }));
  assert.deepEqual(recovered.before, { name: 'Puerto Norte', readings: 1, forecasts: 1 });
  assert.equal(recovered.retry.inserted, false);
  assert.deepEqual(recovered.result, JSON.parse(JSON.stringify(original)));
  assert.deepEqual(recovered.after, recovered.before);
});

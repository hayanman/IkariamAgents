import test from 'node:test';
import assert from 'node:assert/strict';
import { resources } from '../src/catalog.mjs';
import { simulateStock, simulateWine, TEMPORAL_MODEL } from '../src/temporal.mjs';
import { openLedger } from '../src/store.mjs';
import { city, reading as original } from '../examples/city.mjs';

const H = 3600;
const start = Date.parse(original.observedAt);
const at = seconds => new Date(start + seconds * 1000).toISOString().replace('.000Z', 'Z');
const series = {worldId: city.worldId, accountId: city.accountId, cityId: city.cityId, resource: 'wine'};
const reading = {...series, readingId: 'L1', observedAt: at(0), recordedAt: at(120), units: 2000};
const base = {reading, knownAt: at(4*H), targetAt: at(6*H), maxAgeMinutes: 240,
  capacity: 3000, productionPerHour: 100, consumptionPerHour: 60};
const simulate = patch => simulateStock({...base, ...patch});
const move = (id, t, kind, units) =>
  ({...series, id, at: at(t), recordedAt: at(t), state: 'confirmed', kind, units});
const rates = (t, productionPerHour, consumptionPerHour, capacity = 3000) =>
  ({...series, id: 'R' + t, at: at(t), recordedAt: at(t), state: 'confirmed', kind: 'conditions',
    productionPerHour, consumptionPerHour, capacity});
const arrival = move('E', 2*H, 'import', 500);
const departure = move('S', 4*H, 'export', 300);

function blocked(result, status) {
  assert.equal(result.status, status);
  assert.equal('estimatedUnits' in result, false);
  assert.equal('wholeUnits' in result, false);
}

test('2.000 de vino con +100 y −60 por hora dan 2.240 a las seis horas', () => {
  const x = simulate();
  assert.equal(x.status, 'estimated');
  assert.equal(x.model, TEMPORAL_MODEL);
  assert.equal(x.ageMinutes, 240);
  assert.equal(x.estimatedUnits, 2240);
  assert.equal(x.wholeUnits, 2240);
  assert.equal(x.firstEmptyAt, null);
  assert.equal(x.firstFullAt, null);
  assert.equal('steps' in x, false);
});

test('la misma regla sirve para los cinco recursos, con horas parciales', () => {
  for (const resource of resources) {
    const x = simulate({reading: {...reading, resource}, targetAt: at(4*H + 90)});
    assert.equal(x.series.resource, resource);
    assert.equal(x.estimatedUnits, 2161);
  }
  assert.equal(simulate({targetAt: at(4*H + 1)}).wholeUnits, 2160);
});

test('una entrada y una salida se aplican por hora efectiva, sin alterar la entrada', () => {
  const changes = Object.freeze([Object.freeze(departure), Object.freeze(arrival)]);
  const x = simulate({changes, trace: true});
  assert.equal(x.estimatedUnits, 2440);
  assert.deepEqual(x.steps.map(s => s.after), [2080, 2580, 2660, 2360, 2440]);
  assert.deepEqual(x, simulate({changes: [...changes].reverse(), trace: true}));
  assert.equal(changes[0], departure);
});

test('el almacén se llena a las 12:30 y una salida posterior no recupera lo perdido', () => {
  const x = simulate({capacity: 2600, changes: [arrival, departure]});
  assert.equal(x.firstFullAt, at(2.5*H));
  assert.equal(x.overflow, 60);
  assert.equal(x.estimatedUnits, 2380);
  assert.equal(x.unmet, 0);
});

test('una entrega posterior al agotamiento no borra el primer corte ni genera deuda', () => {
  const x = simulate({reading: {...reading, units: 60}, productionPerHour: 0, changes: [arrival]});
  assert.equal(x.firstEmptyAt, at(H));
  assert.equal(x.unmet, 60);
  assert.equal(x.estimatedUnits, 260);
});

test('se detecta el cruce al segundo superior, incluso si al final vuelve a haber saldo', () => {
  const x = simulate({reading: {...reading, units: 1}, productionPerHour: 0, consumptionPerHour: 7,
    changes: [arrival]});
  assert.equal(x.firstEmptyAt, at(515));
  assert.equal(x.unmet, 13);
  assert.equal(x.estimatedUnits, 472);
});

test('los cambios de tasa y capacidad solo afectan al tramo siguiente', () => {
  const x = simulate({changes: [rates(2*H, 0, 60), rates(4*H, 200, 0, 2200)]});
  assert.equal(x.firstFullAt, at(4*H + 4320));
  assert.equal(x.estimatedUnits, 2200);
  assert.equal(x.overflow, 160);
  blocked(simulate({changes: [rates(2*H, 100, 60, 2000)]}), 'inconsistent_capacity');
});

test('un intervalo sin duración y los límites alcanzados por ajuste se representan', () => {
  const initial = {...reading, units: 0, recordedAt: at(0)};
  const x = simulate({reading: initial, knownAt: at(0), targetAt: at(0), trace: true});
  assert.equal(x.firstEmptyAt, at(0));
  assert.equal(x.estimatedUnits, 0);
  assert.deepEqual(x.steps, []);
  const y = simulate({changes: [move('A', H, 'export', 2040), move('B', 2*H, 'import', 2960)]});
  assert.equal(y.firstEmptyAt, at(H));
  assert.equal(y.firstFullAt, at(2*H));
});

test('las tasas fraccionarias no se redondean paso a paso', () => {
  const patch = {productionPerHour: 60.3, consumptionPerHour: 60.1, knownAt: at(5*H),
    maxAgeMinutes: 300, targetAt: at(5*H)};
  const changes = Array.from({length: 299}, (_, i) => rates((i + 1)*60, 60.3, 60.1));
  assert.equal(simulate(patch).estimatedUnits, 2001);
  assert.equal(simulate({...patch, changes}).estimatedUnits, 2001);
  assert.equal(simulate({...patch, changes}).wholeUnits, 2001);
});

test('las tasas nulas, un cero medido y la falta de capacidad se distinguen', () => {
  assert.equal(simulate({productionPerHour: 0, consumptionPerHour: 0}).estimatedUnits, 2000);
  blocked(simulate({productionPerHour: null}), 'missing_rate');
  blocked(simulate({consumptionPerHour: undefined}), 'missing_rate');
  blocked(simulate({capacity: null}), 'missing_capacity');
  blocked(simulate({capacity: 100}), 'inconsistent_capacity');
  blocked(simulate({changes: [rates(H, null, 60)]}), 'missing_rate');
});

test('el corte de conocimiento y la vigencia se aplican a la lectura original', () => {
  blocked(simulate({reading: null}), 'no_reading');
  blocked(simulate({knownAt: at(119)}), 'no_reading');
  assert.equal(simulate({knownAt: at(120)}).estimatedUnits, 2240);
  blocked(simulate({knownAt: at(4*H + 1)}), 'stale');
  const late = {...arrival, recordedAt: at(3*H)};
  assert.equal(simulate({knownAt: at(3*H - 1), changes: [late]}).estimatedUnits, 2240);
  assert.equal(simulate({knownAt: at(3*H), changes: [late]}).estimatedUnits, 2740);
});

test('la apertura incluye efectos previos y simultáneos, el objetivo sí incluye el ajuste final', () => {
  const x = simulate({targetAt: at(4*H), changes: [move('A', -1, 'import', 10),
    move('B', 0, 'export', 15), departure, {...move('C', 5*H, 'export', 15),
      state: 'planned', recordedAt: at(H)}]});
  assert.equal(x.changesApplied, 1);
  assert.equal(x.status, 'estimated');
  assert.equal(x.estimatedUnits, 1860);
});

test('una repetición idéntica no duplica la carga y un mismo id contradictorio bloquea', () => {
  const x = simulate({changes: [arrival, {...arrival, recordedAt: at(3*H)}]});
  assert.equal(x.changesApplied, 1);
  assert.equal(x.estimatedUnits, 2740);
  blocked(simulate({changes: [arrival, {...arrival, units: 499}]}), 'conflict');
});

test('ajustes simultáneos necesitan un orden inequívoco', () => {
  const incoming = move('A', H, 'import', 1200);
  const outgoing = move('B', H, 'export', 300);
  blocked(simulate({changes: [incoming, outgoing]}), 'ambiguous_order');
  blocked(simulate({changes: [{...incoming, order: 1}, {...outgoing, order: 1}]}), 'ambiguous_order');
  const x = simulate({changes: [{...incoming, order: 2}, {...outgoing, order: 1}]});
  assert.equal(x.estimatedUnits, 3000);
  assert.equal(x.overflow, 140);
  blocked(simulate({changes: [{...incoming, order: 1}, {...outgoing, order: 2}]}), 'insufficient_space');
});

test('una entrega anunciada permite comparar dos escenarios y nunca acredita recepción', () => {
  const planned = {...arrival, state: 'planned', recordedAt: at(120)};
  const patch = {knownAt: at(120), changes: [planned]};
  const a = simulate(patch);
  const b = simulate({...patch, includePlanned: true});
  assert.equal(a.status, 'scenario');
  assert.equal(b.status, 'scenario');
  assert.equal(a.plansExcluded, 1);
  assert.equal(a.estimatedUnits, 2240);
  assert.equal(b.plansIncluded, 1);
  assert.equal(b.estimatedUnits, 2740);
  blocked(simulate({changes: [planned]}), 'unresolved');
  blocked(simulate({changes: [{...departure, state: 'uncertain'}], includePlanned: true}), 'unresolved');
});

test('una operación imposible informa del desfase sin inventar saldo', () => {
  const a = simulate({changes: [move('A', H, 'export', 2050)]});
  const b = simulate({changes: [move('B', H, 'import', 1000)]});
  blocked(a, 'insufficient_stock');
  assert.equal(a.shortBy, 10);
  blocked(b, 'insufficient_space');
  assert.equal(b.shortBy, 40);
});

test('aislamiento por mundo, cuenta, ciudad y recurso', () => {
  for (const key of Object.keys(series)) {
    assert.throws(() => simulate({changes: [{...arrival, [key]: 'other'}]}), /otra serie/);
  }
  assert.throws(() => simulate({reading: {...reading, resource: 'other'}}), /desconocido/);
});

test('se rechazan horas inválidas, cantidades mal formadas y confirmaciones imposibles', () => {
  for (const v of [-1, NaN, '40', Infinity, 1e-7]) assert.throws(() => simulate({productionPerHour: v}));
  for (const v of [0, -10, 0.1, '50', Number.MAX_SAFE_INTEGER+1]) {
    assert.throws(() => simulate({changes: [{...arrival, units: v}]}));
  }
  assert.throws(() => simulate({targetAt: at(1)}), /precede/);
  assert.throws(() => simulate({knownAt: '2026-02-31T12:00:00Z'}), /UTC/);
  assert.throws(() => simulate({targetAt: '2026-12-28T15:00:00'}), /UTC/);
  assert.throws(() => simulate({changes: [{...arrival, recordedAt: at(0)}]}), /Confirmación/);
  assert.throws(() => simulate({changes: [{...arrival, state: 'maybe'}]}), /evidencia/);
});

test('el puente con SQLite respeta conflictos y no persiste proyecciones exploratorias', () => {
  const ledger = openLedger(':memory:');
  const {reading: unused, ...scenario} = base;
  try {
    ledger.saveCity(city);
    blocked(simulateWine(ledger, city, scenario), 'no_reading');
    ledger.record(city, {...original, units: 2000});
    const result = simulateWine(ledger, city, {...scenario, changes: [arrival, departure]});
    assert.equal(result.estimatedUnits, 2440);
    assert.equal(ledger.summary(city).readings, 1);
    assert.equal(ledger.summary(city).forecasts, 0);
    assert.equal(ledger.latest(city, at(4*H)).reading.units, 2000);
    ledger.record(city, {...original, eventId: 'L2', units: 10});
    blocked(simulateWine(ledger, city, scenario), 'conflict');
    assert.throws(() => simulateWine(ledger, city, base), /registro/);
  } finally { ledger.close(); }
});

test('una lectura nueva que ya incluye una salida impide volver a restarla', () => {
  const x = simulate({reading: {...reading, units: 2360, recordedAt: at(4*H), observedAt: at(4*H)},
    changes: [arrival, departure]});
  assert.equal(x.changesApplied, 0);
  assert.equal(x.estimatedUnits, 2440);
});

test('un mismo movimiento a ambos lados de la apertura requiere conciliación', () => {
  const prior = {...arrival, at: at(-1)};
  blocked(simulate({changes: [prior, arrival]}), 'conflict');
  blocked(simulate({changes: [arrival, prior]}), 'conflict');
});

test('la proyección de un año sin movimientos requiere un único tramo', () => {
  const year = 365*24*H;
  const x = simulate({targetAt: at(year), trace: true});
  assert.equal(x.steps.length, 1);
  assert.equal(x.estimatedUnits, 3000);
  assert.equal(x.firstFullAt, at(25*H));
  assert.equal(x.overflow, 40*365*24 - 1000);
});

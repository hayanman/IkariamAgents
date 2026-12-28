import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openLedger } from '../src/store.mjs';

const account = {worldId: 'w', accountId: 'a'};
const city = cityId => ({...account, cityId, name: 'Ciudad ' + cityId});
const route = {originId: 'A', destinationId: 'B', cargo: {wine: 300}};
const at = hhmm => '2026-12-28T' + hhmm + ':00Z';
const common = {knownAt: at('14:00'), targetAt: at('14:00'), maxAgeMinutes: 240,
  productionPerHour: 100, consumptionPerHour: 60, capacity: 3000};
const stationary = {...common, productionPerHour: 0, consumptionPerHour: 0};
const input = (cityId, resource = 'wine') => ({...stationary, reading: {
  ...account, cityId, resource, readingId: 'r', observedAt: at('10:00'), recordedAt: at('10:00'), units: 1000
}});
function proof(kind, source, hhmm, evidenceId = kind, patch = {}) {
  return {...route, movementId: 'M42', kind, source, evidenceId, at: at(hhmm),
    observedAt: at(hhmm), recordedAt: at(hhmm), ...patch};
}
const debit = proof('debit', 'port', '12:00');
const departure = proof('departure', 'fleet', '12:05');
const receipt = proof('receipt', 'cities', '13:00');
const returned = proof('ships_free', 'fleet', '14:00');
const facts = [debit, departure, receipt, returned];
const notice = {...route, source: 'player', kind: 'notice', caseId: 'C1',
  evidenceId: 'note', observedAt: at('12:01'), recordedAt: at('12:01')};
const attempt = {...route, source: 'ikanager', kind: 'attempt', caseId: 'T1',
  evidenceId: 'attempt', observedAt: at('11:58'), recordedAt: at('11:58')};
const link = {source: 'review', kind: 'link', caseId: 'C1', movementId: 'M42',
  evidenceId: 'link', observedAt: at('13:05'), recordedAt: at('13:05'), basis: 'Detalle del movimiento'};
function store(t) {
  const ledger = openLedger(':memory:');
  t.after(() => ledger.close());
  for (const [c, units] of [['A', 2000], ['B', 1000]]) {
    ledger.saveCity(city(c));
    ledger.record(city(c), {source: 'test', eventId: 'initial', observedAt: at('10:00'),
      recordedAt: at('10:00'), units});
  }
  const log = ledger.shipments;
  return {ledger, log, add: (...rows) => log.ingest(account, rows),
    review: (time = '14:00') => log.review(account, at(time)),
    project: c => log.projectWine(city(c), c === 'A' ? common : stationary)};
}

test('el intento, la orden citada y un aviso manual no generan apuntes físicos', t => {
  const {add, review, project} = store(t);
  add(attempt, notice, {...notice, source: 'balance', kind: 'hint', evidenceId: 'delta',
    caseId: 'H1', movementId: 'M42'});
  const r = review();
  assert.equal(r.effects.length, 0);
  assert.equal(r.movements.length, 0);
  assert.equal(r.cases.length, 3);
  assert.ok(r.cases.every(c => c.status === 'pending' && c.blockRepeat));
  assert.equal(project('A').status, 'unresolved');
  assert.equal(project('B').status, 'unresolved');
});

test('salida, descuento, recepción y disponibilidad de barcos son hechos diferentes', t => {
  const {add, review, project} = store(t);
  add(departure);
  assert.equal(review().movements[0].status, 'sent');
  assert.equal(review().effects.length, 0);
  assert.equal(project('A').issues[0].reason, 'debit_unknown');
  assert.equal(project('B').issues[0].reason, 'receipt_unknown');
  add(debit);
  assert.equal(project('A').estimatedUnits, 1860);
  assert.equal(project('B').status, 'unresolved');
  add(receipt);
  assert.equal(project('B').estimatedUnits, 1300);
  assert.equal(review().movements[0].status, 'delivered');
  assert.equal(review().movements[0].ships_free, null);
  add(returned);
  assert.equal(review().movements[0].ships_free.at, at('14:00'));
  assert.equal(review().effects.length, 2);
});

test('una salida manual sin aviso previo se descubre sin inventar su autor', t => {
  const {add, review, project} = store(t);
  add(...facts);
  assert.equal(review().movements[0].attribution, 'unattributed');
  assert.equal(project('A').estimatedUnits, 1860);
  add({...notice, movementId: 'M42'});
  const r = review();
  assert.equal(r.movements.length, 1);
  assert.equal(r.movements[0].attribution, 'manual_reported');
  assert.equal(r.cases[0].status, 'linked');
  assert.equal(project('A').estimatedUnits, 1860);
  assert.equal(project('B').estimatedUnits, 1300);
});

test('una coincidencia sin clave nunca basta, el enlace revisado no añade otra salida', t => {
  const {add, review, project} = store(t);
  add(notice, ...facts);
  assert.deepEqual(review().cases[0].candidates, ['M42']);
  assert.equal(review().cases[0].status, 'pending');
  assert.equal(project('A').status, 'unresolved');
  add(link, link);
  const r = review();
  assert.equal(r.cases[0].status, 'linked');
  assert.deepEqual(r.movements[0].linkedCases, ['C1']);
  assert.equal(r.effects.length, 2);
  assert.equal(project('A').estimatedUnits, 1860);
});

test('un intento y una declaración sobre el mismo ID conservan una sola contabilidad', t => {
  const {add, review, project} = store(t);
  add({...attempt, movementId: 'M42'}, {...notice, movementId: 'M42'}, ...facts);
  const r = review();
  assert.equal(r.movements[0].attribution, 'ambiguous');
  assert.equal(r.effects.length, 2);
  assert.equal(project('B').estimatedUnits, 1300);
});

test('una segunda pantalla o diez reintentos no vuelven a aplicar el transporte', t => {
  const {add, review, project, log} = store(t);
  add(...facts);
  for (let i = 0; i < 10; i++) {
    assert.deepEqual(add({...receipt, recordedAt: at('13:15')}), {inserted: 0, duplicates: 1});
  }
  add({...receipt, source: 'port', observedAt: at('13:10'), recordedAt: at('13:11')});
  const r = review();
  assert.equal(r.evidenceCount, 5);
  assert.equal(r.movements[0].receipt.evidence.length, 2);
  assert.equal(r.effects.length, 2);
  assert.equal(log.evidence(account, 'cities', receipt.evidenceId).recordedAt, at('13:00'));
  assert.equal(project('B').changesApplied, 1);
});

test('una referencia sin manifiesto y un plazo vencido no prueban entrega', t => {
  const {add, review, project} = store(t);
  add(departure, {kind: 'reference', source: 'cities', movementId: 'M42', evidenceId: 'partial',
    observedAt: at('13:20'), recordedAt: at('13:20')});
  const r = review();
  assert.equal(r.references.length, 1);
  assert.equal(r.movements[0].status, 'sent');
  assert.equal(project('B').status, 'unresolved');
  assert.equal(r.effects.length, 0);
});

test('dos trayectos idénticos con claves distintas son dos envíos reales', t => {
  const {add, review, project} = store(t);
  const other = [debit, departure, receipt].map(row => ({...row, movementId: 'M43',
    evidenceId: row.evidenceId + '-2', order: 2}));
  add(...facts.map(row => ({...row, order: 1})), ...other);
  assert.equal(review().movements.length, 2);
  assert.equal(review().effects.length, 4);
  assert.equal(project('B').estimatedUnits, 1600);
  add(notice);
  assert.equal(review().cases[0].status, 'ambiguous');
  assert.equal(project('A').status, 'unresolved');
  add(link);
  assert.equal(project('A').estimatedUnits, 1560);
});

test('una sola prueba no salda por sí sola dos intentos locales', t => {
  const {add, review, project} = store(t);
  add({...attempt, movementId: 'M42'}, {...attempt, movementId: 'M42', caseId: 'T2', evidenceId: 'try2'}, ...facts);
  assert.ok(review().cases.every(c => c.status === 'ambiguous' && c.blockRepeat));
  assert.equal(review().effects.length, 2);
  assert.equal(project('B').status, 'unresolved');
});

test('el mismo material ya incorporado en una lectura no se contabiliza de nuevo', t => {
  const {add, ledger, project, review} = store(t);
  add(...facts);
  ledger.record(city('A'), {source: 'test', eventId: 'new', observedAt: at('12:00'),
    recordedAt: at('12:01'), units: 1780});
  assert.equal(project('A').estimatedUnits, 1860);
  assert.equal(project('A').changesApplied, 0);
  assert.equal(project('A').coveredEffects, 1);
  assert.equal(project('B').changesApplied, 1);
  ledger.record(city('B'), {source: 'test', eventId: 'new', observedAt: at('13:10'),
    recordedAt: at('13:12'), units: 1300});
  assert.equal(project('B').estimatedUnits, 1300);
  assert.equal(project('B').changesApplied, 0);
  assert.equal(review().effects.length, 2);
});

test('la hora de recepción incierta no se redondea y una lectura posterior puede cubrirla', t => {
  const {add, review, project, log} = store(t);
  add({...receipt, at: null});
  assert.equal(review().movements[0].status, 'delivered');
  assert.equal(review().effects[0].at, null);
  assert.equal(project('B').issues[0].reason, 'time_unknown');
  const current = input('B');
  Object.assign(current.reading, {units: 1300, observedAt: at('13:01'), recordedAt: at('13:03')});
  assert.equal(log.projectStock(current).estimatedUnits, 1300);
  assert.equal(log.projectStock(current).coveredEffects, 1);
  add({...receipt, source: 'port', at: at('12:59'), recordedAt: at('13:30')});
  assert.equal(review('13:20').effects[0].at, null);
  assert.equal(project('B').estimatedUnits, 1300);
});

test('la llegada puede conocerse antes de la salida sin inventar el descuento', t => {
  const {add, project, review, log} = store(t);
  add(receipt, {...departure, recordedAt: at('13:30')}, {...debit, recordedAt: at('13:31')});
  assert.equal(review('13:10').effects.length, 1);
  assert.equal(review('13:10').movements[0].departure, null);
  const early = {...common, knownAt: at('13:10')};
  assert.equal(log.projectWine(city('A'), early).status, 'unresolved');
  assert.equal(project('A').estimatedUnits, 1860);
  assert.equal(project('B').estimatedUnits, 1300);
});

test('una contradicción preserva la evidencia y aísla solo las series implicadas', t => {
  const {add, log, review, project} = store(t);
  add(debit, receipt, {...receipt, source: 'port', destinationId: 'C', recordedAt: at('13:15')});
  assert.equal(review('13:14').movements[0].status, 'delivered');
  assert.equal(review().movements[0].status, 'conflict');
  assert.equal(review().effects.length, 0);
  assert.equal(project('A').status, 'unresolved');
  assert.equal(log.projectStock(input('C')).status, 'unresolved');
  assert.equal(log.projectStock(input('D')).estimatedUnits, 1000);
  assert.equal(log.projectStock(input('A', 'wood')).estimatedUnits, 1000);
});

test('la identidad local errónea y las dos horas incompatibles no se fuerzan', t => {
  const {add, review, project} = store(t);
  add({...notice, movementId: 'M42', cargo: {wine: 301}}, ...facts);
  assert.equal(review().cases[0].status, 'conflict');
  assert.equal(project('A').status, 'unresolved');
  add({...receipt, evidenceId: 'other-time', at: at('12:58')});
  assert.ok(review().movements[0].conflicts.includes('receipt'));
});

test('la entrega anterior a la salida no se considera un viaje válido', t => {
  const {add, review} = store(t);
  add(departure, {...receipt, at: at('11:59')});
  assert.deepEqual(review().movements[0].conflicts, ['chronology']);
  assert.equal(review().effects.length, 0);
});

test('un lote fallido se revierte sin sobrescribir ni perder la primera recepción', t => {
  const {add, review, log} = store(t);
  add(debit);
  assert.throws(() => add(receipt, {...debit, cargo: {wine: 400}}), /Colisión/);
  assert.equal(review().evidenceCount, 1);
  assert.equal(log.evidence(account, 'port', 'debit').cargo.wine, 300);
  assert.equal(log.evidence(account, 'cities', 'receipt'), null);
  assert.throws(() => add(departure, {...receipt, source: 'player'}), /Fuente/);
  assert.equal(review().evidenceCount, 1);
  add(receipt);
  assert.equal(review().evidenceCount, 2);
});

test('una disponibilidad de flota independiente no resuelve el destino de la carga', t => {
  const {add, review, project} = store(t);
  add(attempt, {source: 'fleet', kind: 'ships_free', caseId: attempt.caseId, evidenceId: 'free',
    observedAt: at('13:00'), recordedAt: at('13:01')});
  const r = review();
  assert.equal(r.cases[0].shipsFree, true);
  assert.equal(r.cases[0].status, 'pending');
  assert.equal(r.effects.length, 0);
  assert.equal(project('A').status, 'unresolved');
});

test('un aviso general de turno manual invalida las aperturas anteriores', t => {
  const {add, ledger, project} = store(t);
  add({source: 'player', kind: 'session', evidenceId: 'S', observedAt: at('12:30'), recordedAt: at('12:31')});
  assert.equal(project('A').issues[0].reason, 'manual_session');
  ledger.record(city('A'), {source: 'test', eventId: 'new', observedAt: at('13:00'),
    recordedAt: at('13:00'), units: 800});
  assert.equal(project('A').estimatedUnits, 840);
  assert.equal(project('B').status, 'unresolved');
});

test('carga mixta, claves independientes y proyecciones en lote', t => {
  const {add, log, review} = store(t);
  add({...debit, cargo: {wine: 300, wood: 400}}, {...receipt, cargo: {wood: 400, wine: 300}});
  assert.equal(add({...debit, cargo: {wood: 400, wine: 300}}).duplicates, 1);
  const r = review();
  assert.equal(new Set(r.effects.map(e => e.id)).size, 4);
  const options = [input('A'), input('A','wood'), input('B'), input('B','wood')];
  const results = log.projectMany(account, common.knownAt, options);
  assert.deepEqual(results.map(x => x.estimatedUnits), [700, 600, 1300, 1400]);
  assert.throws(() => log.projectMany(account, at('13:00'), options), /distinto/);
  assert.throws(() => log.projectMany({...account, accountId: 'z'}, common.knownAt, options), /distinto/);
});

test('la misma referencia en otra cuenta o mundo se mantiene aislada', t => {
  const {log, review} = store(t);
  for (const key of ['accountId', 'worldId']) {
    const other = {...account, [key]: 'other'};
    log.ingest(other, facts);
    assert.equal(log.review(other, common.knownAt).effects.length, 2);
  }
  assert.equal(review().evidenceCount, 0);
});

test('las pruebas incompletas, mal fechadas o sin identidad no crean efectos', t => {
  const {add, review, log} = store(t);
  for (const patch of [{movementId: ''}, {at: at('13:01')}, {originId: 'B'}, {source:'balance'},
    {cargo: {}}, {cargo:{gold:3}}, {cargo:{wine:-3}}, {cargo:{wine:1.5}}, {order:-1},
    {recordedAt: at('12:40')}, {unexpected: true}, {accountId:'other'}]) {
    assert.throws(() => add({...receipt, ...patch}));
  }
  assert.throws(() => log.projectWine(city('A'), {...common, changes: [debit]}), /exclusivamente/);
  assert.throws(() => add({...link, basis: ''}));
  assert.equal(review().evidenceCount, 0);
});

test('la conciliación sobrevive a un reinicio de proceso y a la recepción tardía', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'ikanager-event-'));
  const path = join(tmp, 'state.sqlite');
  let ledger;
  try {
    ledger = openLedger(path);
    ledger.shipments.ingest(account, [attempt]);
    ledger.close();
    ledger = null;
    const script = `
      import {openLedger} from ${JSON.stringify(new URL('../src/store.mjs',import.meta.url).href)};
      const ledger = openLedger(process.argv[1]);
      const {shipments:log} = ledger;
      const scope = ${JSON.stringify(account)};
      const first = log.review(scope, ${JSON.stringify(common.knownAt)});
      if (first.cases[0].status !== 'pending' || !first.cases[0].blockRepeat) throw Error();
      const batch = ${JSON.stringify([debit,departure,receipt,{...link,caseId:attempt.caseId}])};
      log.ingest(scope, batch);
      log.ingest(scope, batch);
      ledger.close();
    `;
    execFileSync(process.execPath, ['--input-type=module', '-e', script, path]);
    ledger = openLedger(path);
    const r = ledger.shipments.review(account, common.knownAt);
    assert.equal(r.cases[0].status, 'linked');
    assert.equal(r.movements.length, 1);
    assert.equal(r.movements[0].status, 'delivered');
    assert.equal(r.effects.length, 2);
    assert.equal(r.evidenceCount, 5);
  } finally {
    ledger?.close();
    rmSync(tmp,{recursive:true,force:true});
  }
});

test('las 120 permutaciones de cinco avisos dan un viaje y dos ajustes', () => {
  function* permutations(rows) {
    if (!rows.length) yield [];
    for (const [i, head] of rows.entries()) {
      for (const tail of permutations(rows.filter((_, n) => n !== i))) yield [head, ...tail];
    }
  }
  const inputs = [debit, departure, receipt, {...notice, movementId: 'M42'},
    {...receipt, source: 'port', evidenceId: 'seen-again', at: null, recordedAt: at('13:30')}];
  let reference, count = 0;
  for (const batch of permutations(inputs)) {
    const ledger = openLedger(':memory:');
    try {
      const log = ledger.shipments;
      for (const row of batch) log.ingest(account, [row]);
      const result = log.review(account, common.knownAt);
      reference ??= result;
      assert.deepEqual(result, reference);
      assert.equal(result.movements.length, 1);
      assert.equal(result.effects.length, 2);
      assert.deepEqual(log.projectMany(account, common.knownAt, [input('A'),input('B')])
        .map(x => x.estimatedUnits), [700,1300]);
      count++;
    } finally { ledger.close(); }
  }
  assert.equal(count, 120);
});

test('la consulta de un caso separa dos operaciones e incorpora una identificación tardía', t => {
  const {log, add, review} = store(t);
  const lookup = (key, time = '14:00') => log.inspect(account, at(time), key);
  add(notice, {...attempt, destinationId: 'Z'}, debit, departure, {...receipt, at: null});
  const pending = lookup({caseId: notice.caseId});
  assert.equal(pending.status, 'unknown');
  assert.equal(pending.candidateCount, 1);
  assert.equal(pending.blockRepeat, true);
  add({...notice, evidenceId: 'clarification', movementId: 'M42', observedAt: at('13:40'),
    recordedAt: at('13:41')});
  assert.equal(lookup({caseId: notice.caseId}, '13:40').status, 'unknown');
  const manual = lookup({caseId: notice.caseId});
  assert.equal(manual.caseStatus, 'linked');
  assert.equal(manual.status, 'delivered');
  assert.equal(manual.attribution, 'manual_reported');
  assert.deepEqual(manual.debit, {at: at('12:00')});
  assert.deepEqual(manual.receipt, {by: at('13:00')});
  assert.equal(manual.shipsFree, false);
  assert.equal(manual.caseId, notice.caseId);
  assert.equal(JSON.stringify(manual).includes(JSON.stringify(attempt.caseId)), false);
  assert.ok(JSON.stringify(manual).length < JSON.stringify(review()).length);
  assert.equal(lookup({caseId: attempt.caseId}).caseStatus, 'pending');
  assert.equal(lookup({movementId: 'M42'}).status, 'delivered');
  assert.equal(lookup({movementId: 'M43'}).status, 'unknown');
  assert.throws(() => lookup({caseId: 'C1', movementId: 'M42'}));
  assert.throws(() => lookup({}));
});

test('un mismo movimiento atribuido a dos intentos no confirma ninguno de los dos', t => {
  const {add, review, log} = store(t);
  add({...attempt, movementId: 'M42'}, {...attempt, movementId: 'M42',
    caseId: 'T2', evidenceId: 'attempt2'}, ...facts);
  const result = review();
  assert.equal(result.movements[0].status, 'delivered');
  assert.deepEqual(result.movements[0].linkedCases, []);
  for (const c of result.cases) {
    assert.equal(c.movementId, null);
    assert.equal(c.shipsFree, false);
    assert.equal(log.inspect(account, common.knownAt, {caseId: c.caseId}).status, 'unknown');
  }
});

test('un dato de flota anterior al intento o a la salida no libera los barcos', t => {
  const {add, log} = store(t);
  add(attempt, {source: 'fleet', kind: 'ships_free', caseId: attempt.caseId,
    evidenceId: 'old', observedAt: at('11:30'), recordedAt: at('12:10')});
  const c = log.inspect(account, common.knownAt, {caseId: attempt.caseId});
  assert.equal(c.caseStatus, 'conflict');
  assert.equal(c.shipsFree, false);
  add(departure, proof('ships_free','fleet','12:03'));
  const m = log.inspect(account, common.knownAt, {movementId: 'M42'});
  assert.equal(m.status, 'conflict');
  assert.deepEqual(m.conflicts, ['chronology']);
  assert.equal(m.shipsFree, undefined);
});

test('un nuevo intento necesita identidad propia aunque repita la carga', t => {
  const {add, review, project} = store(t);
  add({...attempt, movementId:'M42'}, {...attempt, evidenceId:'attempt2',
    observedAt:at('11:59'), recordedAt:at('11:59')}, ...facts);
  assert.equal(review().cases[0].status, 'conflict');
  assert.equal(review().movements[0].attribution, 'unattributed');
  assert.equal(project('A').status, 'unresolved');
});

test('la prueba encontrada tras releer ambos saldos queda cubierta en las dos ciudades', t => {
  const {add, ledger, project, review} = store(t);
  for (const [id, units] of [['A',1830], ['B',1300]]) {
    ledger.record(city(id), {source:'test', eventId:'fresh', observedAt:at('13:15'),
      recordedAt:at('13:16'), units});
  }
  add(...[debit,receipt].map(row => ({...row, observedAt:at('13:30'), recordedAt:at('13:35')})));
  assert.equal(review('13:20').effects.length, 0);
  assert.equal(review().effects.length, 2);
  assert.equal(project('A').estimatedUnits, 1860);
  assert.equal(project('B').estimatedUnits, 1300);
  for (const id of ['A','B']) {
    assert.equal(project(id).changesApplied, 0);
    assert.equal(project(id).coveredEffects, 1);
  }
});

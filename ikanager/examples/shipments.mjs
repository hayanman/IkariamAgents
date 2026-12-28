import { openLedger } from '../src/store.mjs';

// Ciudades ficticias. Horas de Madrid el 28 de diciembre, almacenadas en UTC.
const account = { worldId: 'demo', accountId: 'A01' };
const origin = {...account, cityId: 'A', name: 'Puerto Azul'};
const destination = {...account, cityId: 'B', name: 'Bahía Verde'};
const route = {originId: 'A', destinationId: 'B', cargo: {wine: 300}};
const time = hm => new Date('2026-12-28T' + hm + ':00+01:00').toISOString().replace('.000Z','Z');
const ledger = openLedger(':memory:');
const log = ledger.shipments;
const proof = (kind, source, evidenceId, hm) => ({
  ...route, movementId: 'M42', kind, source, evidenceId, at: time(hm),
  observedAt: time(hm), recordedAt: time(hm)
});
function record(city, units, hm, eventId) {
  ledger.record(city, {eventId, units, source: 'demo', observedAt: time(hm), recordedAt: time(hm)});
}
function project(city) {
  const x = log.projectWine(city, {knownAt: time('14:00'), targetAt: time('14:00'),
    maxAgeMinutes: 300, productionPerHour: city === origin ? 100 : 0,
    consumptionPerHour: city === origin ? 60 : 0, capacity: 3000});
  return x.estimatedUnits ?? x.status;
}
const show = step => {
  const r = log.review(account, time('14:00'));
  const m = r.movements[0];
  return {paso: step, pruebas: r.evidenceCount, movimientos: r.movements.length,
    efectos: r.effects.length, origen: project(origin), destino: project(destination),
    entrega: r.movements.some(x => x.status === 'delivered'), flotaLibreAcreditada: !!m?.ships_free};
};
try {
  ledger.saveCity(origin);
  ledger.saveCity(destination);
  record(origin, 2000, '10:00', 'A0');
  record(destination, 1000, '10:00', 'B0');
  const results = [];
  const notice = {...route, source: 'player', kind: 'notice', caseId: 'C1',
    evidenceId: 'N1', observedAt: time('12:01'), recordedAt: time('12:01')};
  log.ingest(account, [notice]);
  results.push(show('Aviso manual sin ID'));
  const debit = proof('debit', 'port', 'P1', '12:00');
  const departure = proof('departure', 'fleet', 'F1', '12:05');
  log.ingest(account, [debit, departure]);
  results.push(show('Coincidencia pendiente de vincular'));
  log.ingest(account, [{kind: 'link', source: 'review', caseId: 'C1', movementId: 'M42',
    evidenceId: 'V1', observedAt: time('12:07'), recordedAt: time('12:07'),
    basis: 'Referencia de movimiento comunicada y contrastada con el detalle del puerto'}]);
  results.push(show('Salida vinculada'));
  const receipt = proof('receipt', 'cities', 'R1', '13:00');
  log.ingest(account, [receipt, receipt, proof('receipt', 'port', 'P2', '13:00')]);
  results.push(show('Entrega vista en dos fuentes'));
  log.ingest(account, [notice, debit, departure, receipt]);
  results.push(show('Reimportación'));
  record(origin, 1820, '13:00', 'A1');
  record(destination, 1300, '13:00', 'B1');
  log.ingest(account, [proof('ships_free', 'fleet', 'F2', '14:00')]);
  results.push(show('Saldos posteriores y barcos libres'));
  console.table(results);
  console.log(log.inspect(account, time('14:00'), {caseId: 'C1'}));
} finally {
  ledger.close();
}

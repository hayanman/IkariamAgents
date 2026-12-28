import { openLedger } from '../src/store.mjs';

// Una página de transporte ficticia trae también otros campos de la ciudad.
// La rutina recibe los campos interpretados y nunca consulta el juego.
const account = {worldId: 'demo', accountId: 'prueba'};
const origin = {...account, cityId: 'A', name: 'Puerto Azul'};
const wine = {...origin, resource: 'wine'};
const iso = hours => new Date(Date.parse('2026-12-28T09:00:00Z') + hours * 3600000)
  .toISOString().replace('.000Z','Z');
const ledger = openLedger(':memory:');
const {uncertainty, observations} = ledger;
try {
  ledger.saveCity(origin);
  const fields = {'stocks.wine': iso(0), 'stocks.wood': iso(0), 'production_per_hour.wine': iso(0),
    'wine_consumption_per_hour': iso(0), capacity: iso(0)};
  const page = {...account, captureId: 'parte-1', source: 'daily', recordedAt: iso(0), cities: [{
    id: 'A', stocks: {wine: 2000, wood: 4000}, production_per_hour: {wine: 100},
    wine_consumption_per_hour: 60, capacity: {wine: 10000}, field_times: fields
  }]};
  const policy = {lastFullAt: iso(0)};
  console.log('Parte inicial', observations.capture(account, page));
  const baseline = uncertainty.watch(wine, {knownAt: iso(0)}, policy);
  console.log('Revisión de la ciudad estable', baseline.review);
  console.table([0,1,6,12,24].map(h => {
    const {band: b} = uncertainty.assess(wine, {knownAt: iso(0), targetAt: iso(h)}, policy);
    return {horas: h, vino: b.estimate, margen: +(b.estimate - b.lower).toFixed(2),
      inferior: +b.lower.toFixed(2), superior: +b.upper.toFixed(2)};
  }));
  const bonus = {...account, captureId: 'puerto-1', source: 'transport', recordedAt: iso(6),
    cities: [{id: 'A', stocks: {wine: 2235, wood: 4050}, field_times: {
      'stocks.wine': iso(6), 'stocks.wood': iso(5.5)}}]};
  console.log('Lectura aprovechada', observations.capture(account, bonus));
  console.log('Repetición', observations.capture(account, bonus));
  const [check] = uncertainty.audit(wine, iso(6));
  console.log('Contraste a las seis horas', {previsto: check.band.estimate,
    observado: check.actual, exceso: check.error, dentro: !check.below && !check.above});
  const newer = uncertainty.assess(wine, {knownAt: iso(6), targetAt: iso(12)}, policy);
  console.log('Nueva apertura y plazo general sin desplazar', newer.band, newer.review);

  const other = {...account, cityId: 'B', name: 'Bahía Verde', resource: 'wine'};
  ledger.saveCity(other);
  ledger.record(other, {source:'daily', eventId:'B0', observedAt:iso(0), recordedAt:iso(0), units:240});
  const low = uncertainty.assess(other, {knownAt: iso(0), productionPerHour: 0,
    consumptionPerHour: 60, capacity: 10000}, {...policy, reserve:60, leadMinutes:120});
  console.log('Ciudad con riesgo de agotar la reserva, horas UTC', low.review);
} finally {
  ledger.close();
}

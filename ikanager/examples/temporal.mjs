import { openLedger } from '../src/store.mjs';
import { simulateWine } from '../src/temporal.mjs';
import { city, reading } from './city.mjs';

// 28 de diciembre, hora de Madrid. La lectura de H1 se recibe dos minutos después.
const hour = h => '2026-12-28T' + String(h - 1).padStart(2, '0') + ':00:00Z';
const lot = { worldId: city.worldId, accountId: city.accountId, cityId: city.cityId, resource: 'wine' };
const movements = [
  { ...lot, id: 'A', state: 'confirmed', kind: 'import', at: hour(12), recordedAt: hour(12), units: 500 },
  { ...lot, id: 'B', state: 'confirmed', kind: 'export', at: hour(14), recordedAt: hour(14), units: 300 }
];
const scenario = {
  knownAt: hour(14), targetAt: hour(16), maxAgeMinutes: 360,
  productionPerHour: 100, consumptionPerHour: 60, capacity: 3000
};
const ledger = openLedger(':memory:');
try {
  ledger.saveCity(city);
  ledger.record(city, { ...reading, units: 2000 });
  for (const [label, changes, capacity] of [
    ['Solo producción y consumo', [], 3000],
    ['Con dos movimientos', movements, 3000],
    ['Con espacio limitado', movements, 2600]
  ]) {
    const result = simulateWine(ledger, city, { ...scenario, changes, capacity, trace: true });
    console.log(label, '·', result.status);
    if (!result.steps) throw new Error(result.status);
    console.table(result.steps.map(step => ({
      hora: new Date(step.to ?? step.at).toLocaleTimeString('es-ES',
        {timeZone: 'Europe/Madrid', hour: '2-digit', minute: '2-digit'}),
      cambio: { flow: 'Flujo', import: 'Entrada', export: 'Salida' }[step.kind],
      antes: step.before, variación: step.after - step.before, después: step.after
    })));
    console.log('Saldo a las 16:00', result.estimatedUnits, '· Excedente', result.overflow);
  }
  console.log('Estado de la base al terminar', ledger.summary(city));
} finally {
  ledger.close();
}

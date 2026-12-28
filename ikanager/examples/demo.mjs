import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openLedger } from '../src/store.mjs';
import { city, reading, scenario } from './city.mjs';

const directory = mkdtempSync(join(tmpdir(), 'ikanager-'));
const path = join(directory, 'demo.sqlite');
let ledger;
try {
  ledger = openLedger(path);
  ledger.saveCity(city);
  ledger.record(city, reading);
  const { reading: original, projection } = ledger.forecast(city, scenario);
  console.log('Lectura original (unidades de vino)', original.units);
  console.log('Estimación dos horas después', projection.estimated_units);
  ledger.close();
  ledger = undefined;

  ledger = openLedger(path);
  ledger.saveCity({ ...city, name: 'Puerto Norte' });
  const retry = ledger.record(city, { ...reading, recordedAt: '2026-12-28T09:07:00Z' });
  console.log('¿Se creó una lectura al repetir la importación?', retry.inserted ? 'Sí' : 'No');
  const summary = ledger.summary(city);
  console.log('Al reabrir', summary.name, '· lecturas', summary.readings, '· previsiones', summary.forecasts);
  ledger.record(city, {
    ...reading, eventId: 'L2', units: 300,
    observedAt: '2026-12-28T08:00:00Z', recordedAt: '2026-12-28T09:10:00Z'
  });
  const now = ledger.latest(city, '2026-12-28T09:10:00Z');
  console.log('Última lectura tras recibir un dato anterior', now.reading.units);
} finally {
  ledger?.close();
  rmSync(directory, { recursive: true, force: true });
}

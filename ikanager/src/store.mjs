import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { MODEL, estimateWine, utc } from './wine.mjs';
import { shipmentLog } from './shipment-log.mjs';
import { observations } from './observations.mjs';
import { uncertaintyLog } from './uncertainty-log.mjs';
import { empireReader } from './empire.mjs';
import { watchJournal } from './watch-log.mjs';
import { incidentJournal } from './incident-log.mjs';
import { shrineJournal } from './shrine-log.mjs';

const schema = readFileSync(new URL('./schema.sql', import.meta.url), 'utf8');

function text(value) {
  if (typeof value !== 'string' || !value.trim() || value !== value.trim()) {
    throw new TypeError('Texto vacío, inválido o con espacios en los extremos');
  }
  return value;
}

function identity({ worldId, accountId, cityId }) {
  return [worldId, accountId, cityId].map(text);
}

// Permite que el anfitrión de H3 decida cuándo abrir y confirmar la transacción.
export function inventoryTables(db) {
  function saveCity(city) {
    db.prepare(`INSERT INTO cities VALUES (?, ?, ?, ?)
      ON CONFLICT(world_id, account_id, city_id) DO UPDATE SET name = excluded.name`)
      .run(...identity(city), text(city.name));
  }

  function record(city, { source, eventId, observedAt, recordedAt, units }) {
    const key = [...identity(city), text(source), text(eventId)];
    if (!Number.isSafeInteger(units) || units < 0) throw new RangeError('Saldo inválido');
    if (utc(recordedAt) < utc(observedAt)) throw new RangeError('Registro anterior a la lectura');

    const result = db.prepare(`INSERT INTO wine_readings
      (world_id, account_id, city_id, source, event_id, observed_at, recorded_at, units)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(world_id, account_id, city_id, source, event_id) DO NOTHING`)
      .run(...key, observedAt, recordedAt, units);
    const reading = db.prepare(`SELECT * FROM wine_readings WHERE
      world_id=? AND account_id=? AND city_id=? AND source=? AND event_id=?`).get(...key);
    // El reintento puede llegar más tarde. Se conserva la primera recepción.
    if (reading.observed_at !== observedAt || reading.units !== units) {
      throw new Error('El mismo evento contiene datos diferentes');
    }
    return { inserted: result.changes === 1, reading };
  }

  function latest(city, knownAt) {
    const key = [...identity(city), utc(knownAt)];
    const rows = db.prepare(`WITH visible AS (
        SELECT * FROM wine_readings WHERE world_id=? AND account_id=? AND city_id=?
        AND recorded_at <= ?
      )
      SELECT * FROM visible WHERE observed_at=(SELECT MAX(observed_at) FROM visible)
      ORDER BY recorded_at, reading_id`).all(...key);
    if (!rows.length) return { status: 'no_reading' };
    if (rows.some(row => row.units !== rows[0].units)) {
      return { status: 'conflict', readingIds: rows.map(row => row.reading_id) };
    }
    return { status: 'observed', reading: rows[0] };
  }

  return {saveCity, record, latest};
}

export function openLedger(path) {
  const db = new DatabaseSync(path);
  const {saveCity, record, latest} = inventoryTables(db);
  let shipments, readings, uncertainty, empire;
  try {
    db.exec(schema);
    shipments = shipmentLog(db, latest);
    readings = observations(db, record);
    uncertainty = uncertaintyLog(db, readings, shipments);
    empire = empireReader(db);
  } catch (error) {
    db.close();
    throw error;
  }

  function forecast(city, scenario) {
    const state = latest(city, scenario.knownAt);
    if (state.status !== 'observed') return state;
    const calculation = estimateWine(state.reading, scenario);
    if (calculation.status !== 'estimated') return { ...calculation, reading: state.reading };
    const key = [state.reading.reading_id, MODEL, scenario.knownAt, scenario.targetAt,
      scenario.netUsePerHour, scenario.maxAgeMinutes];
    db.prepare(`INSERT INTO wine_forecasts
      (reading_id, model, known_at, target_at, net_use_per_hour, max_age_minutes, estimated_units)
      VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING`).run(...key, calculation.estimatedUnits);
    const projection = db.prepare(`SELECT * FROM wine_forecasts WHERE
      reading_id=? AND model=? AND known_at=? AND target_at=? AND net_use_per_hour=?
      AND max_age_minutes=?`).get(...key);
    if (projection.estimated_units !== calculation.estimatedUnits) {
      throw new Error('La previsión guardada difiere del cálculo para la misma versión');
    }
    return { status: 'estimated', reading: state.reading, projection };
  }

  function summary(city) {
    const key = identity(city);
    return db.prepare(`SELECT c.name, count(DISTINCT r.reading_id) AS readings,
      count(f.forecast_id) AS forecasts FROM cities c
      LEFT JOIN wine_readings r USING(world_id, account_id, city_id)
      LEFT JOIN wine_forecasts f USING(reading_id)
      WHERE c.world_id=? AND c.account_id=? AND c.city_id=?
      GROUP BY c.world_id, c.account_id, c.city_id`).get(...key);
  }

  return { saveCity, record, latest, forecast, summary, shipments, observations: readings, empire,
    watch:watchJournal(db,readings,shipments,empire),
    incidents:incidentJournal(db,readings,shipments),
    shrine:shrineJournal(db),
    uncertainty, close: () => db.close() };
}

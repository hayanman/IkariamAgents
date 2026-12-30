// Adaptador de campos ya visibles y normalizados. Solo persiste números de
// recursos con procedencia y hora propia. Nunca almacena HTML ni abre páginas.
import { resources } from './catalog.mjs';
import { utc } from './wine.mjs';
import { createHash } from 'node:crypto';

export function key(value) {
  if (typeof value !== 'string' || !value || value.trim() !== value) throw new TypeError('Clave inválida');
  return value;
}
export function seriesKey({worldId, accountId, cityId, resource}) {
  if (!resources.includes(resource)) throw new TypeError('Recurso desconocido');
  return [worldId, accountId, cityId, resource].map(key);
}

export function transaction(db, fn, write = false) {
  db.exec(write ? 'BEGIN IMMEDIATE' : 'BEGIN');
  try {
    const value = fn();
    db.exec('COMMIT');
    return value;
  } catch (error) {
    if (db.isTransaction) db.exec('ROLLBACK');
    throw error;
  }
}

const paths = [...resources.flatMap(r => ['stocks.', 'production_per_hour.', 'capacity.'].map(p => p + r)),
  'wine_consumption_per_hour'];
const time = value => utc(typeof value === 'string' ? value.replace(/\.000Z$/, 'Z') : value);
const isRate = p => p.endsWith('_per_hour') || p.startsWith('production_per_hour.');

export function observations(db, record, writeBatch = fn => transaction(db, fn, true)) {
  const write = db.prepare(`INSERT INTO resource_fields
    (world_id,account_id,city_id,path,source,capture_id,observed_at,recorded_at,value)
    VALUES (?,?,?,?,?,?,?,?,?) ON CONFLICT DO NOTHING`);
  const previous = db.prepare(`SELECT observed_at, value FROM resource_fields
    WHERE world_id=? AND account_id=? AND city_id=? AND path=? AND source=? AND capture_id=?`);
  const wine = `SELECT reading_id AS id, observed_at, recorded_at, units AS value, source
    FROM wine_readings WHERE world_id=? AND account_id=? AND city_id=? AND recorded_at<=?`;
  const other = `SELECT field_id AS id, observed_at, recorded_at, value, source
    FROM resource_fields WHERE world_id=? AND account_id=? AND city_id=? AND path=? AND recorded_at<=?`;
  const ordered = direction => ({
    wine: db.prepare(wine+' ORDER BY observed_at '+direction+', recorded_at, reading_id'),
    other: db.prepare(other+' ORDER BY observed_at '+direction+', recorded_at, field_id')
  });
  const chronological = ordered('ASC'), newest = ordered('DESC');

  const seal = db.prepare(`INSERT INTO collection_receipts
    (world_id,account_id,source,capture_id,recorded_at,fingerprint,transit,total)
    VALUES (?,?,?,?,?,?,?,?) ON CONFLICT DO NOTHING`);
  const receipt = db.prepare(`SELECT fingerprint FROM collection_receipts
    WHERE world_id=? AND account_id=? AND source=? AND capture_id=?`);
  function applyCapture(account, page, controls) {
    const {worldId, accountId} = account;
    const source = key(page.source), captureId = key(page.captureId), received = time(page.recordedAt);
    if (page.worldId !== key(worldId) || page.accountId !== key(accountId) ||
        !Array.isArray(page.cities) || !page.cities.length) throw new RangeError('Ámbito de página inválido');
    let inserted = 0, duplicates = 0, skipped = 0;
    const items = [];
    for (const city of page.cities) {
      const cityId = key(city.id);
      for (const path of paths) {
        const [name, resource] = path.split('.');
        const value = resource ? city[name]?.[resource] : city[name];
        if (value === undefined) continue;
        const timestamp = city.field_times?.[path] ?? (name === 'capacity' ? city.field_times?.capacity : null);
        if (!timestamp || !Number.isFinite(value) || value < 0 ||
            (isRate(path) ? value > Number.MAX_SAFE_INTEGER : !Number.isSafeInteger(value))) {
          skipped++;
          continue;
        }
        let seen;
        try { seen = time(timestamp); } catch { skipped++; continue; }
        if (seen > received) { skipped++; continue; }
        if (controls) items.push(JSON.stringify([cityId,path,seen,value]));
        let added;
        if (path === 'stocks.wine') {
          added = record({worldId, accountId, cityId}, {source, eventId: captureId, observedAt: seen,
            recordedAt: received, units: value}).inserted;
        } else {
          const k = [worldId, accountId, cityId, path, source, captureId];
          added = write.run(...k, seen, received, value).changes === 1;
          if (!added) {
            const first = previous.get(...k);
            if (first.observed_at !== seen || first.value !== value) throw new Error('Colisión de campo');
          }
        }
        if (added) inserted++;
        else duplicates++;
      }
    }
    if (controls) {
      if (skipped || !items.length) throw new Error('Revisión incompleta');
      const {transit = null, total = null} = controls;
      const digest = createHash('sha256').update(JSON.stringify([items.sort(),transit,total])).digest('hex');
      const id = [worldId,accountId,source,captureId];
      if (!seal.run(...id,received,digest,transit,total).changes &&
          receipt.get(...id).fingerprint !== digest) throw new Error('Colisión de revisión');
    }
    return {inserted, duplicates, skipped};
  }
  function capture(account, page, controls = null) {
    return writeBatch(() => applyCapture(account,page,controls));
  }
  // La validación y la lectura del navegador terminan antes de abrir el lote.
  // Si la última revisión colisiona, se revierten también las anteriores.
  function captureBatch(account, entries, finish = null) {
    return writeBatch(() => {
      const results=entries.map(({page,controls})=>applyCapture(account,page,controls ?? {}));
      // Solo para escritura síncrona del diagnóstico en la misma base.
      if(finish && finish()!==undefined) throw new Error('Finalización de lote inválida');
      return results;
    });
  }

  // Dos fuentes simultáneas que discrepan generan un único instante en conflicto.
  function read(city, path, knownAt, lastOnly) {
    if (!paths.includes(path)) throw new TypeError('Campo no admitido');
    const k = [key(city.worldId), key(city.accountId), key(city.cityId)];
    const query = lastOnly ? newest : chronological;
    const rows = path === 'stocks.wine' ? query.wine.iterate(...k, utc(knownAt))
      : query.other.iterate(...k, path, utc(knownAt));
    const list = [];
    for (const r of rows) {
      const last = list.at(-1);
      // Recorrer todas las fuentes del último instante, incluso en empate.
      // Los índices permiten detenerse al llegar al instante anterior.
      if (lastOnly && last && last.observedAt !== r.observed_at) break;
      if (last?.observedAt === r.observed_at) {
        if (last.units !== r.value) list[list.length - 1] = {observedAt: r.observed_at, status: 'conflict'};
      } else {
        list.push({status: 'observed', observedAt: r.observed_at, recordedAt: r.recorded_at,
          units: r.value, source: r.source, readingId: String(r.id)});
      }
    }
    return list;
  }
  function history(city, path, knownAt) {
    return read(city, path, knownAt, false);
  }
  function latest(city, path, knownAt) {
    return read(city, path, knownAt, true)[0] ?? {status: 'no_reading'};
  }

  // Un único corte para replanificar la visita. No se transfieren históricos
  // completos ni se consulta cada pareja de ciudad y campo por separado.
  const recent = db.prepare(`WITH samples AS (
    SELECT city_id, path, observed_at, value FROM resource_fields
      WHERE world_id=? AND account_id=? AND recorded_at<=? AND observed_at>=?
    UNION ALL
    SELECT city_id, 'stocks.wine', observed_at, units FROM wine_readings
      WHERE world_id=? AND account_id=? AND recorded_at<=? AND observed_at>=?
    ), ranked AS (
    SELECT *, DENSE_RANK() OVER (PARTITION BY city_id, path ORDER BY observed_at DESC) AS position
    FROM samples)
    SELECT city_id AS cityId, path, observed_at AS observedAt,
      CASE WHEN MIN(value)=MAX(value) THEN 'observed' ELSE 'conflict' END AS status
    FROM ranked WHERE position=1 GROUP BY city_id, path, observed_at ORDER BY city_id, path`);
  function since(account, sinceAt, knownAt) {
    const args = [key(account.worldId),key(account.accountId),utc(knownAt),utc(sinceAt)];
    if (knownAt < sinceAt) throw new RangeError('Corte anterior al inicio');
    return recent.all(...args,...args);
  }
  return {capture, captureBatch, history, latest, since};
}

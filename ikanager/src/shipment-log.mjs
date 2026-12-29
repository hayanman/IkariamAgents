import { adjustments, brief, normalize, reconcile, scopeOf } from './shipment-events.mjs';
import { simulateStock } from './temporal.mjs';
import { utc } from './wine.mjs';

export function shipmentLog(db, latest, writeBatch) {
  const put = db.prepare(`INSERT INTO shipment_evidence
    (world_id, account_id, source, evidence_id, recorded_at, payload)
    VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(world_id, account_id, source, evidence_id) DO NOTHING`);
  const get = db.prepare(`SELECT recorded_at, payload FROM shipment_evidence
    WHERE world_id=? AND account_id=? AND source=? AND evidence_id=?`);
  const visible = db.prepare(`SELECT source, evidence_id, recorded_at, payload FROM shipment_evidence
    WHERE world_id=? AND account_id=? AND recorded_at<=?
    ORDER BY recorded_at, source, evidence_id`);

  function transact(begin, fn) {
    db.exec(begin);
    try {
      const result = fn();
      db.exec('COMMIT');
      return result;
    } catch (error) {
      if (db.isTransaction) db.exec('ROLLBACK');
      throw error;
    }
  }

  // El lote pertenece a una sola cuenta. Un conflicto nunca sustituye datos.
  function ingest(account, inputs) {
    const {worldId, accountId} = scopeOf(account);
    if (!Array.isArray(inputs) || !inputs.length) throw new TypeError('Lote de evidencias vacío');
    const write = writeBatch ?? (fn => transact('BEGIN IMMEDIATE', fn));
    return write(() => {
      let inserted = 0;
      for (const input of inputs) {
        const {source, evidenceId, ...body} = normalize(input);
        const key = [worldId, accountId, source, evidenceId];
        const payload = JSON.stringify(body);
        const result = put.run(...key, input.recordedAt, payload);
        if (result.changes) inserted++;
        else if (get.get(...key).payload !== payload) {
          throw new Error('Colisión de evidencia. Se requiere una referencia nueva para la discrepancia');
        }
      }
      return {inserted, duplicates: inputs.length - inserted};
    });
  }

  function review(account, knownAt) {
    const scope = scopeOf(account);
    const rows = visible.all(scope.worldId, scope.accountId, utc(knownAt)).map(row => ({
      ...JSON.parse(row.payload), source: row.source, evidenceId: row.evidence_id, recordedAt: row.recorded_at
    }));
    return reconcile(scope, rows, knownAt);
  }

  function evidence(account, source, evidenceId) {
    const {worldId, accountId} = scopeOf(account);
    const row = get.get(worldId, accountId, source, evidenceId);
    if (!row) return null;
    return {source, evidenceId, ...JSON.parse(row.payload), recordedAt: row.recorded_at};
  }

  function projectStock(scenario, batch = null) {
    const {reading, knownAt, changes = []} = scenario;
    if (!Array.isArray(changes) || changes.some(c => c.kind !== 'conditions')) {
      throw new TypeError('Los envíos entran exclusivamente por el registro de evidencias');
    }
    if (!reading) return {status: 'no_reading'};
    if (utc(reading.recordedAt) > utc(knownAt)) return {status: 'no_reading'};
    batch ??= review(reading, knownAt);
    const selected = adjustments(batch, reading);
    if (selected.issues.length) return {status: 'unresolved', issues: selected.issues};
    const result = simulateStock({...scenario, changes: [...changes, ...selected.changes]});
    return {...result, coveredEffects: selected.covered.length};
  }

  // Un único corte para consultar varias ciudades, materiales o alternativas.
  function projectMany(account, knownAt, scenarios) {
    const batch = review(account, knownAt);
    return scenarios.map(scenario => {
      const reading = scenario.reading;
      if (scenario.knownAt !== knownAt || (reading && (reading.worldId !== batch.worldId ||
          reading.accountId !== batch.accountId))) throw new RangeError('Cuenta o corte distinto');
      return projectStock(scenario, batch);
    });
  }

  function projectWine(city, scenario) {
    if (Object.hasOwn(scenario, 'reading')) throw new TypeError('La lectura se obtiene del registro');
    // La apertura y el historial de envíos se ven en la misma instantánea SQLite.
    return transact('BEGIN', () => {
      const state = latest(city, scenario.knownAt);
      if (state.status !== 'observed') return state;
      const r = state.reading;
      const reading = {worldId: r.world_id, accountId: r.account_id, cityId: r.city_id, resource: 'wine',
        readingId: String(r.reading_id), observedAt: r.observed_at, recordedAt: r.recorded_at, units: r.units};
      return projectStock({...scenario, reading});
    });
  }

  function inspect(account, knownAt, key) {
    return brief(review(account, knownAt), key);
  }

  // H1.5.4 reutiliza un único corte para auditar y evaluar varias ciudades.
  function snapshot(account, knownAt) {
    const report = review(account, knownAt);
    return {report, project(scenario) {
      if (scenario.knownAt !== knownAt || scenario.reading.worldId !== report.worldId ||
          scenario.reading.accountId !== report.accountId) throw new RangeError('Cuenta o corte distinto');
      return projectStock(scenario, report);
    }};
  }

  return {ingest, review, inspect, evidence, snapshot, projectStock: scenario => projectStock(scenario),
    projectWine, projectMany};
}

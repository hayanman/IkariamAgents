// H1.5.3. Hechos normalizados de envíos entre ciudades de la misma cuenta.
// Una declaración, una prueba del juego y un efecto contable tienen claves distintas.
import { resources } from './catalog.mjs';
import { utc } from './wine.mjs';

const allowed = new Map([
  ['attempt', ['ikanager']], ['notice', ['player']], ['session', ['player']],
  ['session_review', ['review']],
  ['hint', ['balance', 'port', 'fleet', 'cities', 'movements']],
  ['reference', ['cities', 'fleet', 'movements']],
  ['link', ['review']], ['departure', ['fleet', 'movements', 'port']],
  ['debit', ['port', 'movements']], ['receipt', ['cities', 'port', 'movements']],
  ['ships_free', ['fleet']]
]);
const cases = new Set(['notice', 'attempt', 'hint']);
const phases = ['debit', 'departure', 'receipt', 'ships_free'];

function text(value) {
  if (typeof value !== 'string' || value.length === 0 || value.trim() !== value) {
    throw new TypeError('Identificador o referencia inválidos');
  }
  return value;
}

export function scopeOf({ worldId, accountId }) {
  return { worldId: text(worldId), accountId: text(accountId) };
}

function manifest(input) {
  const originId = text(input.originId), destinationId = text(input.destinationId);
  if (originId === destinationId) throw new RangeError('Trayecto sin destino distinto');
  if (!input.cargo || typeof input.cargo !== 'object' || Array.isArray(input.cargo)) {
    throw new TypeError('Carga inválida');
  }
  const lines = Object.entries(input.cargo).sort(([a], [b]) => a.localeCompare(b, 'en'));
  if (!lines.length || lines.some(([key, n]) =>
    !resources.includes(key) || !Number.isSafeInteger(n) || n <= 0)) throw new RangeError('Carga inválida');
  return {originId, destinationId, cargo: Object.fromEntries(lines)};
}

function validateFields(input, extras) {
  const valid = new Set(['kind', 'source', 'evidenceId', 'observedAt', 'recordedAt', ...extras]);
  for (const key of Object.keys(input)) if (!valid.has(key)) throw new TypeError('Campo inesperado ' + key);
}

// El adaptador de la fuente debe comprobar el hecho y asignar una clave estable.
// Si falta una identidad de movimiento fiable solo se admite un indicio.
export function normalize(input) {
  const {kind, source} = input;
  if (!allowed.get(kind)?.includes(source)) throw new TypeError('Fuente incompatible con el hecho');
  const observedAt = utc(input.observedAt);
  if (utc(input.recordedAt) < observedAt) throw new RangeError('Registro anterior a la observación');
  const fact = {kind, source, evidenceId: text(input.evidenceId), observedAt};
  if (kind === 'session') {
    validateFields(input, ['activity']);
    if (input.activity == null) return fact;
    if (input.activity !== 'shipments') throw new TypeError('Actividad desconocida');
    return {...fact, activity:input.activity};
  }
  if (kind === 'session_review') {
    validateFields(input, ['sessionId','basis']);
    return {...fact, sessionId:text(input.sessionId), basis:text(input.basis)};
  }
  if (kind === 'reference') {
    validateFields(input, ['movementId']);
    return {...fact, movementId: text(input.movementId)};
  }
  if (kind === 'link') {
    validateFields(input, ['caseId', 'movementId', 'basis']);
    return {...fact, caseId: text(input.caseId), movementId: text(input.movementId),
      basis: text(input.basis)};
  }
  const routeFields = ['originId', 'destinationId', 'cargo', 'movementId'];
  if (cases.has(kind)) {
    validateFields(input, [...routeFields, 'caseId']);
    return {...fact, ...manifest(input), caseId: text(input.caseId),
      movementId: input.movementId == null ? null : text(input.movementId)};
  }
  if (kind === 'ships_free' && input.caseId != null) {
    // Solo se ha identificado la liberación de los barcos ligados al caso.
    validateFields(input, ['caseId']);
    return {...fact, caseId: text(input.caseId)};
  }
  validateFields(input, [...routeFields, 'at', 'order']);
  const at = input.at == null ? null : utc(input.at);
  if (at && at > observedAt) throw new RangeError('Una previsión no acredita un hecho futuro');
  const order = input.order ?? null;
  if (order != null && (!at || !Number.isSafeInteger(order) || order < 0)) {
    throw new RangeError('Orden inválido');
  }
  return {...fact, ...manifest(input), movementId: text(input.movementId), at, order};
}

function routeKey(row) {
  return JSON.stringify([row.originId, row.destinationId, row.cargo]);
}

function group(rows, key) {
  const groups = new Map();
  for (const row of rows) {
    const k = key(row);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(row);
  }
  return groups;
}

const distinct = values => [...new Set(values.filter(x => x != null))];
const ref = row => [row.source, row.evidenceId];

function phase(rows, kind, conflicts) {
  const facts = rows.filter(r => r.kind === kind);
  if (!facts.length) return null;
  const times = distinct(facts.map(r => r.at)), orders = distinct(facts.map(r => r.order));
  const by = facts.map(r => r.observedAt).sort()[0];
  if (times.length > 1 || orders.length > 1 || times[0] > by) conflicts.push(kind);
  // by es una cota superior. Nunca se convierte en hora efectiva por defecto.
  return {at: times[0] ?? null, by, order: orders[0] ?? null,
    recordedAt: (facts.find(r => r.at != null) ?? facts[0]).recordedAt, evidence: facts.map(ref)};
}

function movement(rows) {
  const conflicts = [];
  const routes = [...group(rows, routeKey).values()].map(g => manifest(g[0]));
  if (routes.length !== 1) conflicts.push('manifest');
  const facts = Object.fromEntries(phases.map(kind => [kind, phase(rows, kind, conflicts)]));
  const {debit, departure, receipt, ships_free} = facts;
  // El orden de registro puede invertirse. El de los efectos físicos debe ser posible.
  if ((departure?.at && receipt && departure.at > (receipt.at ?? receipt.by)) ||
      (debit?.at && receipt && debit.at > (receipt.at ?? receipt.by)) ||
      (departure?.at && ships_free && departure.at > (ships_free.at ?? ships_free.by))) {
    conflicts.push('chronology');
  }
  const status = conflicts.length ? 'conflict' : receipt ? 'delivered' : departure ? 'sent' :
    debit ? 'debited' : 'unknown';
  return {movementId: rows[0].movementId, routes, status, conflicts, ...facts,
    linkedCases: [], attribution: 'unattributed'};
}

function effectsFor(scope, m) {
  if (m.conflicts.length) return [];
  const {originId, destinationId, cargo} = m.routes[0];
  const result = [];
  for (const [phase, kind, cityId] of [['debit', 'export', originId], ['receipt', 'import', destinationId]]) {
    const fact = m[phase];
    if (!fact) continue;
    for (const [resource, units] of Object.entries(cargo)) {
      // La clave no contiene el informe, el autor, la hora ni el turno.
      const id = JSON.stringify([scope.worldId, scope.accountId, m.movementId, phase, resource]);
      result.push({...scope, cityId, resource, id, kind, units, movementId: m.movementId,
        at: fact.at, by: fact.by, order: fact.order, recordedAt: fact.recordedAt});
    }
  }
  return result;
}

// El almacén entrega exclusivamente la evidencia conocida al corte, en orden
// estable. Volver a calcular no modifica los hechos ni materializa otro saldo.
export function reconcile(scope, rows, knownAt) {
  const movements = [...group(rows.filter(r => phases.includes(r.kind) && r.movementId),
    r => r.movementId).values()].map(movement);
  const byId = new Map(movements.map(m => [m.movementId, m]));
  const references = rows.filter(r => r.kind === 'reference').map(r => ({
    movementId: r.movementId, evidence: ref(r), observedAt: r.observedAt
  }));
  const byRoute = group(movements.filter(m => !m.conflicts.length &&
    (m.debit || m.departure || m.receipt)), m => routeKey(m.routes[0]));
  const local = [];
  const orphanRefs = [];
  for (const [caseId, items] of group(rows.filter(r => r.caseId), r => r.caseId)) {
    const statements = items.filter(r => cases.has(r.kind));
    if (!statements.length) {
      orphanRefs.push(caseId);
      continue;
    }
    const routes = [...group(statements, routeKey).values()].map(g => manifest(g[0]));
    const ids = distinct(items.map(r => r.movementId));
    const kinds = distinct(statements.map(r => r.kind));
    const attempts = statements.filter(r => r.kind === 'attempt');
    const attempt = attempts[0];
    const reusedAttempt = distinct(attempts.map(r => r.observedAt)).length > 1;
    const eligible = m => !attempt || [m.debit, m.departure, m.receipt, m.ships_free].every(f =>
      !f || (f.at ?? f.by) >= attempt.observedAt);
    const candidates = (byRoute.get(routeKey(routes[0])) ?? []).filter(eligible);
    const requested = ids.length === 1 ? byId.get(ids[0]) : null;
    const valid = requested && candidates.includes(requested);
    const releases = items.filter(r => r.kind === 'ships_free');
    const earlyRelease = releases.some(r => (attempt && r.observedAt < attempt.observedAt) ||
      (requested?.departure?.at && r.observedAt < requested.departure.at));
    const conflict = routes.length !== 1 || ids.length > 1 || kinds.length > 1 || earlyRelease || reusedAttempt ||
      (requested && (!eligible(requested) || requested.conflicts.length ||
        routeKey(requested.routes[0]) !== routeKey(routes[0])));
    const item = {caseId, kind: kinds[0], routes, evidence: items.map(ref),
      status: conflict ? 'conflict' : valid ? 'linked' : candidates.length > 1 ? 'ambiguous' : 'pending',
      candidates: candidates.map(m => m.movementId), movementId: null,
      shipsFree: !conflict && releases.length > 0, blockRepeat: true};
    if (item.status === 'linked') {
      item.movementId = requested.movementId;
      requested.linkedCases.push(caseId);
    }
    local.push(item);
  }
  const casesById = new Map(local.map(c => [c.caseId, c]));
  for (const m of movements) {
    const linked = m.linkedCases.map(k => casesById.get(k));
    const attempts = linked.filter(c => c.kind === 'attempt');
    const reported = linked.some(c => c.kind === 'notice');
    if (attempts.length > 1) {
      // Una misma prueba física no resuelve dos intentos distintos.
      for (const c of attempts) {
        c.status = 'ambiguous';
        c.movementId = null;
      }
      m.linkedCases = linked.filter(c => c.kind !== 'attempt').map(c => c.caseId);
    }
    if (m.ships_free) for (const id of m.linkedCases) casesById.get(id).shipsFree = true;
    m.attribution = attempts.length > 1 || (attempts.length && reported) ? 'ambiguous' :
      reported ? 'manual_reported' : attempts.length ? 'attempt_linked' : 'unattributed';
  }
  // El aviso acredita una intervención, nunca una cantidad o una hora de salida.
  // La revisión documentada de movimientos se distingue de actualizar los saldos.
  const manualShipments=rows.filter(r=>r.kind==='session' && r.activity==='shipments');
  const pendingSessions=manualShipments.filter(s=>!rows.some(r=>r.kind==='session_review' &&
    r.sessionId===s.evidenceId && r.observedAt>s.observedAt && r.recordedAt>=s.recordedAt));
  return {...scope, knownAt, evidenceCount: rows.length, movements, cases: local,
    pendingSessions:pendingSessions.map(ref),
    sessions: rows.filter(r => r.kind === 'session').map(r => r.observedAt),
    orphanRefs, references, effects: movements.flatMap(m => effectsFor(scope, m))};
}

// Resumen para el consumidor. Las pruebas completas se piden por separado.
export function brief(report, {caseId, movementId}) {
  if ((caseId == null) === (movementId == null)) throw new TypeError('Se requiere una sola clave');
  const base = {worldId: report.worldId, accountId: report.accountId, knownAt: report.knownAt};
  if (caseId != null) {
    text(caseId);
    const c = report.cases.find(item => item.caseId === caseId);
    if (!c) return {...base, caseId, status: 'unknown'};
    Object.assign(base, {caseId, caseStatus: c.status, blockRepeat: c.blockRepeat});
    if (c.status !== 'linked') {
      return {...base, status: 'unknown', candidateCount: c.candidates.length, shipsFree: c.shipsFree};
    }
    movementId = c.movementId;
    base.shipsFree = c.shipsFree;
  }
  text(movementId);
  const m = report.movements.find(item => item.movementId === movementId);
  if (!m) return {...base, movementId, status: 'unknown'};
  if (m.conflicts.length) return {...base, movementId, status: 'conflict', conflicts: m.conflicts};
  const timing = fact => !fact ? null : fact.at ? {at: fact.at} : {by: fact.by};
  return {...base, movementId, status: m.status, attribution: m.attribution, ...m.routes[0],
    debit: timing(m.debit), departure: timing(m.departure), receipt: timing(m.receipt),
    shipsFree: Boolean(base.shipsFree || m.ships_free)};
}

function affects(route, cityId, resource) {
  return (route.originId === cityId || route.destinationId === cityId) && Object.hasOwn(route.cargo, resource);
}

// Separa los ajustes fechados de las dudas que afectan a esta serie concreta.
// Una lectura de apertura se considera posterior a los efectos del mismo segundo.
export function adjustments(report, {cityId, resource, observedAt}) {
  const issues = [], changes = [], covered = [];
  if (report.sessions.some(t => t >= observedAt)) issues.push({reason: 'manual_session'});
  else if (report.pendingSessions?.length) issues.push({reason: 'manual_shipments_pending'});
  for (const c of report.cases) {
    if (c.status !== 'linked' && c.routes.some(r => affects(r, cityId, resource))) {
      issues.push({caseId: c.caseId, reason: c.status});
    }
  }
  for (const m of report.movements) {
    if (!m.routes.some(r => affects(r, cityId, resource))) continue;
    if (m.conflicts.length) {
      issues.push({movementId: m.movementId, reason: 'conflict'});
      continue;
    }
    const origin = m.routes[0].originId === cityId;
    // Una lectura posterior a la recepción completa ya incorpora cualquier
    // descuento de ese viaje, aunque falte la hora exacta en el origen.
    const settledBeforeOpening = m.receipt && (m.receipt.at ?? m.receipt.by) <= observedAt;
    if (origin ? !m.debit && !settledBeforeOpening : !m.receipt) {
      issues.push({movementId: m.movementId, reason: origin ? 'debit_unknown' : 'receipt_unknown'});
    }
  }
  for (const e of report.effects) {
    if (e.cityId !== cityId || e.resource !== resource) continue;
    if ((e.at ?? e.by) <= observedAt) covered.push(e.id);
    else if (!e.at) issues.push({movementId: e.movementId, reason: 'time_unknown'});
    else changes.push({...e, state: 'confirmed'});
  }
  return {issues, changes, covered};
}

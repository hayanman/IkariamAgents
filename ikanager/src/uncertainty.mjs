// H1.5.4. Bandas para planificar. Los porcentajes son reglas iniciales de la
// política, sin interpretación probabilística ni autorización para gastar.
import { utc } from './wine.mjs';

export const POLICY = 'stock.bounds.v1';
export const HORIZONS = Object.freeze([30, 90, 240, 480, 720, 1440]);
const DAY = 86400;
const seconds = stamp => Date.parse(utc(stamp)) / 1000;
const stamp = t => new Date(t * 1000).toISOString().replace('.000Z','Z');

function units(value) {
  if (!Number.isFinite(value) || value < 0 || value > Number.MAX_SAFE_INTEGER) {
    throw new RangeError('Cantidad inválida');
  }
  return value;
}
function whole(value) {
  if (!Number.isSafeInteger(units(value))) throw new RangeError('Se requiere un entero');
  return value;
}

export function horizon(observedAt, targetAt) {
  const age = seconds(targetAt) - seconds(observedAt);
  if (age < 0) throw new RangeError('Horizonte negativo');
  return HORIZONS.find(m => age <= m * 60) ?? null;
}

// Referencia estable al acercarse a cero. La banda conserva al menos una unidad
// por cada lado antes de recortarla por los límites físicos.
export function bounds(estimate, opening, capacity, ageSeconds,
    {daily = 0.05, minDown = 0, minUp = 0} = {}) {
  const scale = Math.max(20, units(estimate), units(opening));
  const drift = units(daily) * units(ageSeconds) / DAY;
  const down = ageSeconds ? Math.max(units(minDown), drift) : 0;
  const up = ageSeconds ? Math.max(units(minUp), drift) : 0;
  if (estimate > units(capacity) || down > 1 || !Number.isFinite(up)) {
    throw new RangeError('Límites inválidos');
  }
  const rounding = ageSeconds > 0 ? 1 : 0;
  return {estimate, scale, daily, down, up, lower: Math.max(0, estimate - Math.max(rounding, scale * down)),
    upper: Math.min(capacity, estimate + Math.max(rounding, scale * up))};
}

export function errorOf(band, actual) {
  const error = band.estimate - units(actual);
  return {error, absolute: Math.abs(error), below: actual < band.lower, above: actual > band.upper,
    over: Math.max(0, error) / band.scale, under: Math.max(0, -error) / band.scale};
}

function performance(rows) {
  let total = 0, below = 0, above = 0;
  for (const r of rows) {
    total += r.absolute;
    if (r.below) below++;
    if (r.above) above++;
  }
  const n = rows.length;
  return {n, below, above, coverage: n ? (n - below - above) / n : null, mae: n ? total / n : null};
}

// Un objetivo por serie e instante. El almacén entrega las comprobaciones
// visibles, ordenadas por hora objetivo. Un mismo tramo no gana varios votos.
export function calibrate(rows) {
  let minDown = 0, minUp = 0;
  const tiers = [];
  for (const minutes of HORIZONS) {
    const seen = rows.filter(r => r.horizon === minutes);
    const clean = seen.filter(r => r.classification === 'clean');
    const chosen = [];
    // Desde la más reciente. Los intervalos que se tocan se pueden encadenar.
    for (let i = clean.length - 1; i >= 0 && chosen.length < 40; i--) {
      const row = clean[i];
      if (!chosen.length || row.targetAt <= chosen.at(-1).observedAt) chosen.push(row);
    }
    const n = chosen.length, days = new Set(chosen.map(r => r.targetAt.slice(0,10))).size;
    const daily = n >= 40 && days >= 7 ? 0.01 : n >= 20 && days >= 3 ? 0.03 : 0.05;
    // Un fallo solapado sí puede ensanchar el margen. La ventana se cierra
    // solo tras 40 controles completos. Nunca se estrecha al alargar el plazo.
    for (const r of clean) {
      if (n === 40 && r.targetAt <= chosen.at(-1).observedAt) continue;
      minDown = Math.max(minDown, r.over);
      minUp = Math.max(minUp, r.under);
    }
    tiers.push({minutes, controls: n, days, daily, minDown, minUp, operational: performance(seen)});
    minDown = Math.max(minDown, daily * minutes / 1440);
    minUp = Math.max(minUp, daily * minutes / 1440);
  }
  // Se conserva una alerta hasta un control limpio posterior. El error manual
  // documentado se mide pero no se interpreta como error de las tasas.
  const relevant = rows.findLast(r => r.classification === 'clean' ||
    (r.classification === 'unexplained' && (r.below || r.above)));
  return {policy: POLICY, tiers, reviewRequired: relevant?.classification === 'unexplained'};
}

// Cada tramo conserva la misma tasa diaria. Desde un punto seguro buscamos
// el primer segundo fuera de los límites, sin sondeo de red.
function firstRisk(state, tiers, {minimum, ceiling, end}) {
  const {current, opening, capacity, net, observedAt, knownAt} = state;
  const origin = seconds(observedAt), now = seconds(knownAt);
  let from = now;
  // Para anticipar un plazo logístico que rebasa el día se conserva al menos
  // el margen inicial fuera de las 24 horas. No se emiten bandas para ese plazo.
  const tail = {...tiers.at(-1), minutes: 2880, daily: .05};
  for (const tier of [...tiers, tail]) {
    const until = Math.min(end, origin + tier.minutes * 60);
    if (until < from) continue;
    const risk = t => {
      const x = Math.max(0, Math.min(capacity, current + net * (t - now) / 3600));
      const b = bounds(x, opening, capacity, t - origin, tier);
      if (minimum != null && b.lower <= minimum) return 'reserve';
      if (ceiling != null && b.upper >= ceiling) return 'capacity';
      return null;
    };
    // Con flujo negativo la escala se mantiene anclada como mínimo al saldo
    // actual. Con flujo positivo el extremo superior crece. Ver docs.
    const initial = risk(from);
    if (initial) return {at: from, reason: initial};
    // Al dejar atrás la observación exacta empieza el mínimo de una unidad.
    if (from === origin && from < until) {
      from++;
      const afterReading = risk(from);
      if (afterReading) return {at: from, reason: afterReading};
    }
    if (risk(until)) {
      let lo = from, hi = until;
      while (hi - lo > 1) {
        const mid = Math.floor((lo + hi) / 2);
        if (risk(mid)) hi = mid;
        else lo = mid;
      }
      return {at: hi, reason: risk(hi)};
    }
    from = until + 1;
    if (from > end) break;
  }
  return null;
}

export function immediate(knownAt, reason) {
  return {status: 'check_now', at: utc(knownAt), waitSeconds: 0, reason};
}

// "lastFullAt" solo avanza tras una lectura integral acreditada. Una apertura
// individual más reciente no renueva el plazo para el resto del imperio.
export function reviewBy(state, profile, options = {}) {
  const {knownAt, observedAt, capacity, net, maxAgeMinutes, nextChangeAt} = state;
  const {lastFullAt, reserve, committed = 0, freeSpace, leadMinutes = 0,
    validUntil, critical = false, cost} = options;
  const now = seconds(knownAt), start = seconds(observedAt);
  if (typeof critical !== 'boolean') throw new TypeError('Indicador crítico inválido');
  const lead = whole(leadMinutes) * 60;
  if (lead > DAY) throw new RangeError('Plazo logístico superior al horizonte de un día');
  const minimum = reserve != null || net < 0 || committed > 0 ? whole(reserve ?? 0) + whole(committed) : null;
  const ceiling = freeSpace != null || net > 0 ? capacity - whole(freeSpace ?? 0) : null;
  whole(committed);
  if (cost != null) whole(cost);
  if (!lastFullAt) return immediate(knownAt, 'no_full_review');
  if (seconds(lastFullAt) > now) throw new RangeError('Revisión integral futura');
  if (critical) return immediate(knownAt, 'critical');
  if (profile.reviewRequired) return immediate(knownAt, 'unexplained_miss');
  if (!horizon(observedAt, knownAt)) return immediate(knownAt, 'expired');
  const optionsAt = [
    {at: seconds(lastFullAt) + DAY, reason: 'daily'},
    {at: start + Math.min(1440, whole(maxAgeMinutes)) * 60, reason: 'expired'}
  ];
  if (validUntil) optionsAt.push({at: seconds(validUntil), reason: 'input_expires'});
  if (nextChangeAt) optionsAt.push({at: seconds(nextChangeAt) - lead, reason: 'change_pending'});
  const first = () => optionsAt.sort((a,b) => a.at - b.at)[0];
  const end = first().at;
  if (end <= now) return immediate(knownAt, first().reason);
  const event = firstRisk(state, profile.tiers, {minimum, ceiling, end: end + lead});
  if (event) optionsAt.push({at: event.at - lead, reason: event.reason, riskAt: stamp(event.at)});
  const winner = first();
  return {status: winner.at <= now ? 'check_now' : 'wait', at: stamp(Math.max(now, winner.at)),
    waitSeconds: Math.max(0, winner.at - now), reason: winner.reason,
    ...(winner.riskAt ? {riskAt: winner.riskAt, deadline: stamp(winner.at)} : {})};
}

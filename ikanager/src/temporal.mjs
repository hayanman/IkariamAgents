// Motor puro de proyección para un material de una ciudad. El reloj es una entrada.
// No crea lecturas, no escribe previsiones y no consulta ni da órdenes al juego.
import { resources } from './catalog.mjs';
import { utc } from './wine.mjs';

export const TEMPORAL_MODEL = 'resource.timeline.v1';
const keys = ['worldId', 'accountId', 'cityId', 'resource'];
const MICRO = 1_000_000n;
const UNIT = 3600n * MICRO; // Una unidad en millonésimas de unidad/h por segundo.

function seconds(value) {
  return Date.parse(utc(value)) / 1000;
}

function instant(t) {
  return new Date(t * 1000).toISOString().replace('.000Z', 'Z');
}

function id(value) {
  if (typeof value !== 'string' || !value || value !== value.trim()) {
    throw new TypeError('Identificador inválido');
  }
  return value;
}

function natural(value) {
  if (!Number.isSafeInteger(value) || value < 0) throw new RangeError('Se requiere un entero no negativo');
  return value;
}

function stock(value) {
  return BigInt(natural(value)) * UNIT;
}

// Las tasas con hasta seis decimales se convierten una vez a enteros exactos.
// Ningún número de presentación se reutiliza como estado del tramo siguiente.
function rate(value) {
  if (!Number.isFinite(value) || value < 0 || value > Number.MAX_SAFE_INTEGER ||
      !/^\d+(?:\.\d{1,6})?$/.test(String(value))) {
    throw new RangeError('Tasa inválida o con más de seis decimales');
  }
  const [whole, fraction = ''] = String(value).split('.');
  return BigInt(whole) * MICRO + BigInt(fraction.padEnd(6, '0'));
}

function amount(ticks) {
  return Number(ticks / UNIT) + Number(ticks % UNIT) / Number(UNIT);
}

function conditions({ productionPerHour, consumptionPerHour, capacity }) {
  return { net: rate(productionPerHour) - rate(consumptionPerHour), limit: stock(capacity) };
}

// Un tramo sin cambios y con las mismas unidades exactas que simulateStock.
// La cobertura comienza en el corte, aunque la observación sea anterior.
export function constantBalance({units,ageSeconds,...rates}) {
  const {net,limit}=conditions(rates);
  const initial=stock(units);
  if(initial>limit)throw new RangeError('Saldo superior al depósito');
  const clamp=x=>x<0n?0n:x>limit?limit:x;
  const now=clamp(initial+net*BigInt(natural(ageSeconds)));
  const after=t=>clamp(now+net*BigInt(natural(t)));
  const loss=net<0n?-net:0n;
  const duration=x=>loss?Number(x/loss)+Number(x%loss)/Number(loss):null;

  function coverage(travelSeconds,untilSeconds) {
    const before=after(travelSeconds);
    const missing=loss*BigInt(natural(untilSeconds))-now;
    const late=loss*BigInt(travelSeconds)-now;
    const base={estimatedNow:amount(now),beforeArrival:amount(before),unassistedSeconds:duration(now)};
    // Agotarse justo al recibir es admisible. Una fracción de segundo sin
    // suministro ya rompe la continuidad, aunque ambas horas se redondeen igual.
    if(missing>0n&&late>0n)return {...base,minimumUnits:null,gapSeconds:duration(late)};
    const load=missing>0n?(missing+UNIT-1n)/UNIT:0n;
    return {...base,minimumUnits:natural(Number(load)),gapSeconds:0,
      afterArrival:amount(before+load*UNIT),coverageSeconds:duration(now+load*UNIT)};
  }
  return {wholeAfter:t=>Number(after(t)/UNIT),roomAfter:t=>Number((limit-after(t))/UNIT),coverage};
}

// Primer segundo entero en el que se ha alcanzado el umbral. Solo se llama
// después de comprobar que ese cruce ocurre dentro del tramo.
function crossing(start, distance, speed) {
  return instant(start + Number((distance + speed - 1n) / speed));
}

function visibleChanges(reading, changes, start, known, target, includePlanned) {
  const events = new Map(), timestamps = new Map();
  const inside = at => start < at && at <= target;
  for (const raw of changes) {
    const recorded = seconds(raw.recordedAt);
    if (recorded > known) continue;
    if (keys.some(key => raw[key] !== reading[key])) throw new RangeError('Movimiento de otra serie');
    const at = seconds(raw.at);
    const eventId = id(raw.id);
    const { state, kind } = raw;
    if (!['confirmed', 'planned', 'uncertain'].includes(state) ||
        !['import', 'export', 'conditions'].includes(kind)) {
      throw new TypeError('Clase o evidencia de cambio desconocida');
    }
    if (state === 'confirmed' && recorded < at) throw new RangeError('Confirmación anterior al efecto');
    // Dos horas para la misma identidad pueden desplazar un cambio a través
    // de la apertura. Filtrar primero podría volver a aplicar un gasto.
    const previousAt = timestamps.get(eventId);
    if (previousAt !== undefined && at !== previousAt && (inside(previousAt) || inside(at))) {
      return { status: 'conflict', eventId };
    }
    timestamps.set(eventId, at);
    // La apertura ya recoge los efectos físicos anteriores y simultáneos.
    if (!inside(at)) continue;
    if (state === 'uncertain' || (state === 'planned' && at <= known)) {
      return { status: 'unresolved', eventId };
    }
    const order = raw.order == null ? null : natural(raw.order);
    const entry = { id: eventId, at, order, kind, state };
    if (kind === 'conditions') {
      if (raw.productionPerHour == null || raw.consumptionPerHour == null) {
        return { status: 'missing_rate', eventId };
      }
      if (raw.capacity == null) return { status: 'missing_capacity', eventId };
      conditions(raw);
      Object.assign(entry, { productionPerHour: raw.productionPerHour,
        consumptionPerHour: raw.consumptionPerHour, capacity: raw.capacity });
    } else {
      entry.units = natural(raw.units);
      if (!entry.units) throw new RangeError('La cantidad del movimiento debe ser positiva');
    }
    const previous = events.get(eventId);
    if (previous && JSON.stringify(previous) !== JSON.stringify(entry)) {
      return { status: 'conflict', eventId };
    }
    events.set(eventId, entry);
  }
  const visible = [...events.values()];
  const plans = visible.filter(e => e.state === 'planned').length;
  const selected = visible.filter(e => includePlanned || e.state !== 'planned');
  selected.sort((a, b) => a.at - b.at || (a.order ?? -1) - (b.order ?? -1));
  for (let i = 1; i < selected.length; i++) {
    const a = selected[i - 1], b = selected[i];
    if (a.at === b.at && (a.order == null || b.order == null || a.order === b.order)) {
      return { status: 'ambiguous_order', at: instant(a.at) };
    }
  }
  return { selected, plans };
}

/**
 * Proyecta desde una lectura hasta targetAt con lo conocido hasta knownAt.
 * Las condiciones iniciales son supuestos del escenario válidos desde observedAt.
 * Cualquier estado de bloqueo carece de estimatedUnits. Véase docs/tiempo.md.
 */
export function simulateStock({ reading, knownAt, targetAt, maxAgeMinutes, productionPerHour,
  consumptionPerHour, capacity, changes = [], includePlanned = false, trace = false }) {
  if (!Array.isArray(changes) || typeof includePlanned !== 'boolean' || typeof trace !== 'boolean') {
    throw new TypeError('Opciones de simulación inválidas');
  }
  const known = seconds(knownAt), target = seconds(targetAt);
  if (target < known) throw new RangeError('El objetivo precede al corte de conocimiento');
  natural(maxAgeMinutes);
  if (!reading) return { status: 'no_reading' };
  const series = Object.fromEntries(keys.map(k => [k, id(reading[k])]));
  if (!resources.includes(series.resource)) throw new RangeError('Material desconocido');
  const start = seconds(reading.observedAt), recorded = seconds(reading.recordedAt);
  if (recorded < start) throw new RangeError('Registro anterior a la observación');
  if (recorded > known) return { status: 'no_reading' };
  const base = { model: TEMPORAL_MODEL, series, readingId: id(reading.readingId),
    observedAt: reading.observedAt, knownAt, targetAt, ageMinutes: (known - start) / 60 };
  let x = stock(reading.units);
  if (base.ageMinutes > maxAgeMinutes) return { ...base, status: 'stale' };
  if (productionPerHour == null || consumptionPerHour == null) return { ...base, status: 'missing_rate' };
  if (capacity == null) return { ...base, status: 'missing_capacity' };
  let { net, limit } = conditions({ productionPerHour, consumptionPerHour, capacity });
  if (x > limit) return { ...base, status: 'inconsistent_capacity', at: reading.observedAt };
  const schedule = visibleChanges(reading, changes, start, known, target, includePlanned);
  if (schedule.status) return { ...base, ...schedule };

  let t = start, overflow = 0n, unmet = 0n;
  let firstEmptyAt = x === 0n ? reading.observedAt : null;
  let firstFullAt = x === limit ? reading.observedAt : null;
  const steps = [];
  function boundaries(at) {
    if (x === 0n) firstEmptyAt ??= instant(at);
    if (x === limit) firstFullAt ??= instant(at);
  }

  function advance(end) {
    if (end === t) return;
    const before = x;
    const raw = before + net * BigInt(end - t);
    if (net > 0n && raw >= limit) firstFullAt ??= crossing(t, limit - before, net);
    if (net < 0n && raw <= 0n) firstEmptyAt ??= crossing(t, before, -net);
    const excess = raw > limit ? raw - limit : 0n;
    const deficit = raw < 0n ? -raw : 0n;
    overflow += excess;
    unmet += deficit;
    x = raw - excess + deficit;
    if (trace) steps.push({ kind: 'flow', from: instant(t), to: instant(end),
      netPerHour: Number(net) / Number(MICRO), before: amount(before), after: amount(x),
      overflow: amount(excess), unmet: amount(deficit) });
    t = end;
  }

  for (const change of schedule.selected) {
    advance(change.at);
    const before = x;
    if (change.kind === 'conditions') {
      ({ net, limit } = conditions(change));
      if (x > limit) return { ...base, status: 'inconsistent_capacity', eventId: change.id, at: instant(t) };
    } else {
      const delta = stock(change.units);
      if (change.kind === 'import') {
        if (x + delta > limit) return { ...base, status: 'insufficient_space', eventId: change.id,
          at: instant(t), shortBy: amount(x + delta - limit) };
        x += delta;
      } else {
        if (x < delta) return { ...base, status: 'insufficient_stock', eventId: change.id,
          at: instant(t), shortBy: amount(delta - x) };
        x -= delta;
      }
    }
    boundaries(t);
    if (trace) steps.push({ ...change, at: instant(t), before: amount(before), after: amount(x) });
  }
  advance(target);
  return { ...base, status: schedule.plans ? 'scenario' : 'estimated',
    estimatedUnits: amount(x), wholeUnits: Number(x / UNIT),
    firstEmptyAt, firstFullAt, overflow: amount(overflow), unmet: amount(unmet),
    changesApplied: schedule.selected.length, plansIncluded: includePlanned ? schedule.plans : 0,
    plansExcluded: includePlanned ? 0 : schedule.plans, ...(trace ? { steps } : {}) };
}

// Puente de solo lectura con H1. Una consulta lógica para todas las alternativas
// si el llamante reutiliza la lectura inicial con simulateStock.
export function simulateWine(ledger, city, scenario) {
  if (Object.hasOwn(scenario, 'reading')) throw new TypeError('La lectura se obtiene del registro');
  const state = ledger.latest(city, scenario.knownAt);
  if (state.status !== 'observed') return state;
  const r = state.reading;
  return simulateStock({ ...scenario, reading: { worldId: r.world_id, accountId: r.account_id,
    cityId: r.city_id, resource: 'wine', readingId: String(r.reading_id),
    observedAt: r.observed_at, recordedAt: r.recorded_at, units: r.units } });
}

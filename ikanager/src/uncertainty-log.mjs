// Congela una trayectoria y la evalúa con los saldos que realmente se observen
// después. No hace falta saber a qué hora llegará el próximo parte.
import { bounds, calibrate, errorOf, horizon, immediate, POLICY, reviewBy } from './uncertainty.mjs';
import { key, seriesKey, transaction } from './observations.mjs';
import { TEMPORAL_MODEL } from './temporal.mjs';
import { utc } from './wine.mjs';
import { shrineJournal, shrineLimit } from './shrine-log.mjs';

const model = TEMPORAL_MODEL + '/' + POLICY;
const seconds = t => Date.parse(utc(t)) / 1000;
const afterMinutes = (at, m) => new Date((seconds(at) + m * 60) * 1000).toISOString().replace('.000Z','Z');
const first = (...dates) => dates.filter(t => t != null).map(utc).sort()[0];

function estimateAt(curve, targetAt) {
  const age = seconds(targetAt) - seconds(curve.observedAt);
  const ahead = seconds(targetAt) - seconds(curve.knownAt);
  const tier = curve.tiers.find(t => t.minutes * 60 >= age);
  if (!tier || ahead < 0 || targetAt > curve.expiresAt ||
      (curve.nextChangeAt && targetAt >= curve.nextChangeAt)) return null;
  const x = Math.max(0, Math.min(curve.capacity, curve.current + curve.net * ahead / 3600));
  return {...bounds(x, curve.opening, curve.capacity, age, tier), horizon: tier.minutes};
}

function affected(report, series, curve, targetAt) {
  const inside = t => curve.observedAt < t && t <= targetAt;
  if (report.sessions.some(inside)) return true;
  return report.effects.some(e => e.cityId === series.cityId && e.resource === series.resource &&
    inside(e.at ?? e.by) && e.recordedAt > curve.knownAt);
}

export function uncertaintyLog(db, readings, shipments) {
  const add = db.prepare(`INSERT INTO forecast_origins VALUES (?,?,?,?,?,?,?) ON CONFLICT DO NOTHING`);
  const origins = db.prepare(`SELECT curve FROM forecast_origins WHERE world_id=? AND account_id=?
    AND city_id=? AND resource=? AND model=? AND known_at<=? ORDER BY known_at`);
  const insertReview = db.prepare(`INSERT INTO forecast_reviews VALUES (?,?,?,?,?,?,?,?) ON CONFLICT DO NOTHING`);
  const reviews = db.prepare(`SELECT observed_at, classification, recorded_at, basis FROM forecast_reviews
    WHERE world_id=? AND account_id=? AND city_id=? AND resource=? AND recorded_at<=? ORDER BY recorded_at`);

  // Las revisiones son anexos. Un dictamen posterior no cambia lo que se sabía antes.
  function classify(series, {observedAt, recordedAt, classification, basis}) {
    const k = seriesKey(series);
    if (utc(recordedAt) < utc(observedAt) || !['clean','manual','unexplained'].includes(classification)) {
      throw new RangeError('Revisión inválida');
    }
    key(basis);
    return transaction(db, () => {
      const row = readings.history(series, 'stocks.' + series.resource, recordedAt)
        .find(r => r.observedAt === observedAt);
      if (row?.status !== 'observed') throw new RangeError('Lectura ausente o contradictoria');
      const inserted = insertReview.run(...k, observedAt, recordedAt, classification, basis).changes === 1;
      if (!inserted) {
        const same = reviews.all(...k, recordedAt).find(r =>
          r.observed_at === observedAt && r.recorded_at === recordedAt);
        if (same.classification !== classification || same.basis !== basis) throw new Error('Colisión de dictamen');
      }
      return {inserted};
    }, true);
  }

  function comparisons(series, knownAt, history, report) {
    const k = seriesKey(series);
    const curves = origins.all(...k, model, knownAt).map(r => JSON.parse(r.curve));
    const labels = new Map(reviews.all(...k, knownAt).map(r => [r.observed_at, r.classification]));
    const out = [];
    let i = 0;
    for (const real of history) {
      const targetAt = real.observedAt;
      // Última curva congelada ESTRICTAMENTE antes de ver ese instante.
      while (i < curves.length && curves[i].knownAt < targetAt) i++;
      if (!i || real.status !== 'observed') continue;
      const curve = curves[i - 1];
      const band = estimateAt(curve, targetAt);
      if (!band) continue;
      let classification = labels.get(targetAt) ?? 'unexplained';
      if (classification === 'clean' && affected(report, series, curve, targetAt)) classification = 'intervened';
      out.push({observedAt: curve.observedAt, knownAt: curve.knownAt, targetAt, regime: curve.regime,
        classification, horizon: band.horizon, band, actual: real.units, ...errorOf(band, real.units)});
    }
    return out;
  }

  function audit(series, knownAt) {
    seriesKey(series);
    return transaction(db, () => comparisons(series, knownAt,
      readings.history(series, 'stocks.' + series.resource, knownAt), shipments.review(series, knownAt)));
  }

  function evaluate(series, scenario, options, save, batch = null) {
    const k = seriesKey(series);
    const {knownAt, targetAt = knownAt, maxAgeMinutes = 1440, changes = []} = scenario;
    if (utc(targetAt) < utc(knownAt)) throw new RangeError('El objetivo precede al corte');
    if (!Array.isArray(changes) || changes.some(c => c.kind !== 'conditions')) {
      throw new TypeError('Los envíos se incorporan por el registro de eventos');
    }
    if (!Number.isSafeInteger(maxAgeMinutes) || maxAgeMinutes < 0 || maxAgeMinutes > 1440) {
      throw new RangeError('Vigencia fuera del límite diario');
    }
    const blocked = (reason, issues) => ({status: 'blocked', reason, review: immediate(knownAt, reason),
      ...(issues ? {issues} : {})});
    const history = readings.history(series, 'stocks.' + series.resource, knownAt);
    const latest = history.at(-1);
    if (latest?.status !== 'observed') return blocked(latest?.status ?? 'no_reading');
    const {observedAt, units} = latest;
    const reading = {...series, ...latest};
    let nextChangeAt = first(...changes.filter(c => utc(c.recordedAt) <= knownAt && utc(c.at) > knownAt)
      .map(c => c.at));
    // Un supuesto explícito debe ser válido desde la apertura. Si falta, usar
    // solo campos compatibles con ese instante, cada uno con su propia vigencia.
    const expiry = [afterMinutes(observedAt, maxAgeMinutes), options.validUntil];
    const params = {};
    let productionAt = observedAt;
    for (const [param, path] of [['productionPerHour','production_per_hour.' + series.resource],
      ['consumptionPerHour', series.resource === 'wine' ? 'wine_consumption_per_hour' : null],
      ['capacity','capacity.' + series.resource]]) {
      if (Object.hasOwn(scenario, param)) params[param] = scenario[param];
      else if (path) {
        const fields = readings.history(series, path, knownAt);
        const firstValue = fields.findLast(r => r.observedAt <= observedAt);
        if (firstValue?.status !== 'observed') return blocked(firstValue?.status === 'conflict' ?
          'conflict' : param === 'capacity' ? 'missing_capacity' : 'missing_rate');
        if (fields.some(r => r.observedAt > observedAt &&
          (r.status !== 'observed' || r.units !== firstValue.units))) return blocked('changed_input');
        expiry.push(afterMinutes(fields.at(-1).observedAt, maxAgeMinutes));
        if (param === 'productionPerHour') productionAt = firstValue.observedAt;
        params[param] = firstValue.units;
      }
    }
    if (params.productionPerHour > 0) {
      const shrine = shrineJournal(db).outlook(series,knownAt);
      const limit = shrineLimit(shrine,series.resource,productionAt);
      if (limit.reason) return blocked(limit.reason);
      if (limit.until) {
        nextChangeAt = first(nextChangeAt,limit.until);
        expiry.push(limit.until);
      }
    }
    const expiresAt = first(...expiry);
    if (expiresAt <= knownAt) return blocked('expired');
    batch ??= shipments.snapshot(series, knownAt);
    const now = batch.project({reading, ...params, knownAt, targetAt: knownAt, maxAgeMinutes,
      changes, trace: true});
    if (now.status !== 'estimated') return blocked(now.status, now.issues);
    const active = now.steps.findLast(r => r.kind === 'conditions') ?? params;
    const {productionPerHour, consumptionPerHour, capacity} = active;
    const net = (Math.round(productionPerHour * 1e6) - Math.round(consumptionPerHour * 1e6)) / 1e6;
    const regime = JSON.stringify([productionPerHour, consumptionPerHour, capacity]);
    const checks = comparisons(series, knownAt, history, batch.report);
    const profile = calibrate(checks.filter(c => c.regime === regime));
    const curve = {observedAt, knownAt, readingId: latest.readingId, regime, expiresAt, nextChangeAt,
      opening: Math.max(units, now.estimatedUnits), current: now.estimatedUnits, net, capacity,
      tiers: profile.tiers.map(({minutes, daily, minDown, minUp}) => ({minutes, daily, minDown, minUp}))};
    const band = estimateAt(curve, targetAt);
    if (!band) return blocked('outside_horizon');
    const tier = profile.tiers.find(t => t.minutes === band.horizon);
    let review = reviewBy({...curve, maxAgeMinutes}, profile, {...options, validUntil: expiresAt});
    let decision = null;
    if (options.cost != null) {
      const required = options.cost + (options.committed ?? 0) + (options.reserve ?? 0);
      decision = required <= band.lower ? 'sufficient' : required > band.upper ? 'insufficient' : 'uncertain';
      if (decision === 'uncertain' && review.status === 'wait') review = immediate(knownAt, 'decision_uncertain');
    }
    const out = {status: 'estimated', observedAt, knownAt, targetAt, band, decision, review,
      controls: tier.controls, days: tier.days, operational: tier.operational, policy: POLICY};
    if (save) {
      const data = JSON.stringify(curve);
      out.inserted = add.run(...k, knownAt, model, data).changes === 1;
      if (!out.inserted && origins.all(...k, model, knownAt).at(-1).curve !== data) {
        throw new Error('El pronóstico de ese corte ya está congelado');
      }
    }
    return out;
  }

  // Comparte la transacción y la lectura de movimientos. Devuelve solo el
  // primer plazo y los datos a revisar en él. El llamante define la cobertura.
  function nextReview(account, knownAt, lastFullAt, requests) {
    if (!Array.isArray(requests) || !requests.length) throw new TypeError('Sin series que evaluar');
    return transaction(db, () => {
      const batch = shipments.snapshot(account, knownAt);
      if (lastFullAt && utc(lastFullAt) > knownAt) throw new RangeError('Revisión integral futura');
      const daily = lastFullAt ? afterMinutes(lastFullAt,1440) : knownAt;
      if (daily <= knownAt) return {...immediate(knownAt, lastFullAt ? 'daily' : 'no_full_review'), scope: 'full'};
      const reviews = requests.map(({series, scenario, options}) => {
        if (series.worldId !== account.worldId || series.accountId !== account.accountId ||
            (scenario?.knownAt && scenario.knownAt !== knownAt)) throw new RangeError('Cuenta o corte distinto');
        const {review} = evaluate(series, {...scenario, knownAt}, {...options,lastFullAt}, false, batch);
        return {cityId: series.cityId, resource: series.resource, ...review};
      });
      const at = first(...reviews.map(r => r.at));
      if (daily <= at) return {scope:'full', status:'wait', reason:'daily', at:daily,
        waitSeconds: seconds(daily) - seconds(knownAt)};
      const due = reviews.filter(r => r.at === at);
      return {scope:'targeted', status:due[0].status, at, waitSeconds:due[0].waitSeconds,
        items: due.map(({cityId,resource,reason}) => ({cityId,resource,reason}))};
    });
  }

  return {classify, audit, nextReview,
    assess: (series, scenario, options = {}) => transaction(db, () => evaluate(series, scenario, options, false)),
    watch: (series, scenario, options = {}) => transaction(db, () => evaluate(series, scenario, options, true), true)
  };
}

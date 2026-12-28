import {resources} from './catalog.mjs';
import {key} from './observations.mjs';
import {utc} from './wine.mjs';
import {chooseViews} from './views.mjs';

const plus = (t,seconds) => new Date(Date.parse(utc(t)) + seconds*1000).toISOString().replace('.000Z','Z');
const first = values => values.length ? [...values].sort()[0] : null;
const paths = {'resource.stock':'stocks','resource.production':'production_per_hour',
  'resource.capacity':'capacity','wine.consumption':'wine_consumption_per_hour'};
function token(g) {
  const name = paths[g.field];
  return name ? JSON.stringify([g.cityId, g.field === 'wine.consumption' ? name : name+'.'+g.resource]) : null;
}

export function inventory(cityIds,productionByCity = {}) {
  for (const [id,items] of Object.entries(productionByCity)) {
    if (!cityIds.includes(id) || !Array.isArray(items) || new Set(items).size !== items.length ||
        items.some(r => !resources.includes(r))) throw new TypeError('Perfil de producción incorrecto');
  }
  return cityIds.flatMap(cityId => [...resources.map(resource => ({field:'resource.stock',resource,cityId})),
    {field:'wine.consumption',cityId},
    ...(Object.hasOwn(productionByCity,cityId) ? productionByCity[cityId] : [])
      .map(resource => ({field:'resource.production',cityId,resource}))]);
}

// El plazo ya descuenta el tiempo necesario para actuar. Al programar una
// ventana externa, el llamante debe descontar también los tiempos de lectura.
export function groupWindows(needs,now,inSession = false) {
  utc(now);
  for (const n of needs) if (utc(n.from) > utc(n.by)) throw new RangeError('Ventana invertida');
  const deadline = first(needs.map(n => n.by));
  if (!deadline) return {at:null,group:[],late:0};
  const useNow = deadline <= now || (inSession && needs.some(n => n.from <= now));
  const at = useNow ? now : deadline;
  const group = needs.filter(n => n.from <= at);
  return {at,group,late:group.filter(n => n.by < now).length};
}

function fromReview(review) {
  const needs = [], checks = [];
  if (review?.scope !== 'targeted') return {needs,checks};
  for (const {cityId,resource,reason} of review.items) {
    const base = {from:review.at,by:review.at,reason,urgent:true};
    const want = field => needs.push({...base,cityId,field,...(field === 'wine.consumption' ? {} : {resource})});
    want('resource.stock');
    const refresh = ['expired','input_expires','changed_input','conflict','change_pending'].includes(reason);
    if (refresh || ['missing_capacity','inconsistent_capacity','insufficient_space'].includes(reason))
      want('resource.capacity');
    if (refresh || reason === 'missing_rate') {
      want('resource.production');
      if (resource === 'wine') want('wine.consumption');
    }
    if (['unresolved','ambiguous_order','unexplained_miss','insufficient_stock','insufficient_space'].includes(reason)) {
      needs.push({...base,field:'movement.phase'});
      checks.push({cityId,resource,reason,at:review.at});
    }
  }
  return {needs,checks};
}

// Congelar los motivos de esta ronda evita cambiar la hora mínima en cada
// reintento. Los plazos se vuelven a calcular al iniciar la siguiente ronda.
export function syncRound(ledger,{account,cityIds,knownAt,lastFullAt = null,requests = [],
  windows = [],daily = inventory(cityIds),premium = false,budget = Infinity}) {
  const scope = {worldId:key(account.worldId),accountId:key(account.accountId)};
  const cities = [...cityIds];
  utc(knownAt);
  if (lastFullAt !== null && utc(lastFullAt) > knownAt) throw new RangeError('Última revisión futura');
  if (!daily.length || daily.some(g => !token(g))) throw new TypeError('Perfil diario sin registro de campos');
  for (const {series} of requests) if (series.worldId !== scope.worldId ||
    series.accountId !== scope.accountId || !cities.includes(series.cityId) || !resources.includes(series.resource))
    throw new RangeError('Serie ajena a la visita');
  const review = requests.length ? ledger.uncertainty.nextReview(scope,knownAt,lastFullAt,requests) : null;
  const day = lastFullAt ? plus(lastFullAt,86400) : knownAt;
  const cutoff = day < knownAt ? knownAt : day;
  const {needs,checks} = fromReview(review);
  // La revisión integral tiene precedencia en H1.5.4. Rescatar las alertas
  // inmediatas para no relegarlas al final de un inventario con presupuesto.
  if (review?.scope === 'full' && review.at <= knownAt) {
    for (const {series,scenario = {},options} of requests) {
      if (scenario.knownAt && scenario.knownAt !== knownAt) throw new RangeError('Corte distinto');
      const state = ledger.uncertainty.assess(series,{...scenario,knownAt},{...options,lastFullAt:knownAt});
      if (state.review.at <= knownAt) {
        const urgent = fromReview({scope:'targeted',at:knownAt,items:[{...series,reason:state.review.reason}]});
        needs.push(...urgent.needs);
        checks.push(...urgent.checks);
      }
    }
  }
  const required = daily.map(g => ({...g,from:cutoff,by:cutoff,reason:'inventory'}));
  const pending = [...required,...needs,...windows.map(w => ({...w}))];
  const tried = new Set(), confirmed = new Map();
  let remaining = budget, clock = knownAt, proposed = null;
  // Validar el ámbito incluso de las ventanas futuras.
  chooseViews({cityIds:cities,goals:pending,premium,budget,searchLimit:0});
  groupWindows(pending,knownAt);

  function plan({now = clock,open = null,inSession = false} = {}) {
    if (utc(now) < clock || now >= plus(knownAt,86400)) throw new RangeError('Reiniciar ronda con otro corte');
    clock = now;
    const available = new Map(), conflicts = [];
    const start = first(pending.filter(n => n.from <= now && token(n)).map(n => n.from));
    if (start) {
      for (const row of ledger.observations.since(scope,start,now)) {
        const id = JSON.stringify([row.cityId,row.path]);
        if (row.status === 'observed') available.set(id,row.observedAt);
        else if (pending.some(n => token(n) === id && row.observedAt >= n.from)) conflicts.push(row);
      }
    }
    const satisfied = g => {
      const observedAt = token(g) ? available.get(token(g)) : confirmed.get(signalKey(g));
      return observedAt !== undefined && observedAt >= g.from;
    };
    const missing = pending.filter(g => !satisfied(g));
    const completedAt = required.every(satisfied) ? first(required.map(g => available.get(token(g)))) : null;
    const agenda = groupWindows(missing,now,inSession || open != null || tried.size > 0);
    const goals = agenda.at === now ? agenda.group.map(g => ({...g,urgent:!!g.urgent ||
      (g.reason !== 'inventory' && g.by <= now)})) : [];
    const selection = chooseViews({cityIds:cities,goals,premium,open,attempted:[...tried],budget:remaining});
    proposed = selection.views[0] ?? null;
    const future = agenda.at > now ? agenda.at : first(missing.filter(n => n.from > now).map(n => n.by));
    const reassess = (review?.scope === 'targeted' && review.at <= now) || completedAt !== null;
    const status = proposed ? 'read' : goals.length ? 'blocked' : reassess || !future ? 'review' : 'wait';
    return {status,review,dailyDue:day,completedAt,remainingDaily:required.filter(n => !satisfied(n)).length,
      at:status === 'review' ? now : agenda.at,nextAt:future,late:agenda.late,reused:pending.length-missing.length,
      requiresSession:selection.opens > 0 && !inSession && open == null && !tried.size,
      conflicts,reconcile:checks.filter(c => c.at <= now),...selection};
  }

  // Informar también del fallo o de la lectura parcial. Únicamente los campos
  // que realmente constan en el registro quitan trabajo de la siguiente pasada.
  function attempted(id) {
    if (!proposed || proposed.id !== id) throw new Error('Vista no propuesta');
    tried.add(id);
    remaining -= proposed.opens;
    proposed = null;
  }
  // Para informes adicionales solo se acredita la lectura de la columna en
  // esta visita. Nunca escribir cantidades, eventos o confirmaciones de entrega.
  function signalKey(g) {
    return JSON.stringify([g.field,g.cityId,g.resource,g.arm]);
  }
  function confirm(signal) {
    if (!proposed || proposed.id !== signal.view || signal.worldId !== scope.worldId ||
        signal.accountId !== scope.accountId || signal.verified !== true || token(signal) ||
        !proposed.targets.some(g => signalKey(g) === signalKey(signal) && utc(signal.observedAt) >= g.from) ||
        signal.observedAt > clock) throw new Error('Evidencia insuficiente');
    confirmed.set(signalKey(signal),signal.observedAt);
  }
  return {plan,attempted,confirm};
}

// Ficha breve para el operador. Los objetivos y pruebas se conservan en local.
export function brief(plan) {
  const firstView = plan.views[0];
  return {status:plan.status,at:plan.at,next:firstView?.id ?? null,
    hover:firstView?.hover ?? [],opens:plan.opens,dailyMissing:plan.remainingDaily,
    deferred:plan.deferred.length,unsupported:plan.unsupported.length,
    conflicts:plan.conflicts.length,reconcile:plan.reconcile.length};
}

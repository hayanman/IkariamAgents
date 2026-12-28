// H1.5.5 · Cobertura de necesidades en una visita. Se minimizan aperturas
// lógicas y después el volumen relativo. No se estiman peticiones HTTP.
import {catalog, resources} from './catalog.mjs';
import {key} from './observations.mjs';
import {sources} from './sources.mjs';

const types = new Map(catalog.map(f => [f.id,f]));
const byId = new Map(sources.map(s => [s.id,s]));
const bit = n => 1n << BigInt(n);
const any = (a,b) => (a & b) !== 0n;
const pick = (goals,mask) => goals.filter((_,i) => any(bit(i),mask));
const identity = g => JSON.stringify([g.field,g.cityId,g.resource,g.arm]);

function distinct(goals,cities) {
  const unique = new Map();
  for (const g of goals) {
    const type = types.get(g.field);
    if (!type || (type.keys.includes('city') && !g.cityId) ||
        (g.cityId != null && !cities.includes(g.cityId)) ||
        (g.field.startsWith('resource.') && !g.resource) ||
        (g.resource != null && !resources.includes(g.resource)) ||
        (g.field.startsWith('wine.') && g.resource != null && g.resource !== 'wine') ||
        (g.field === 'force.present' && !['land','navy'].includes(g.arm)))
      throw new TypeError('Objetivo fuera del catálogo o ámbito');
    const id = identity(g);
    if (!unique.has(id) || g.urgent) unique.set(id,g);
  }
  return [...unique.values()];
}

function candidates(cities,goals,{premium,open,attempted}) {
  const result = [];
  for (const s of sources) {
    if ((s.premium && !premium) || s.scope === 'inline' || !s.offers.length) continue;
    const variants = s.scope === 'city' ? cities : s.scope === 'resource' ? resources : [null];
    for (const part of variants) {
      const id = part == null ? s.id : s.id + ':' + encodeURIComponent(part);
      if (attempted.includes(id)) continue;
      const cityId = s.scope === 'city' ? part : null;
      const resource = s.scope === 'resource' ? part : null;
      // Solo abrir un puerto si precisamos el puerto. Si ya está abierto,
      // sí podemos reciclar su cabecera incluso sin objetivos portuarios.
      if (s.id === 'port' && id !== open &&
          !goals.some(g => g.cityId === cityId && s.offers.includes(g.field))) continue;
      const header = s.id === 'city' || s.id === 'port';
      const fields = new Set(s.offers);
      if (header) {
        for (const f of byId.get('tooltip').offers) fields.add(f);
        for (const f of ['fleet.free','fleet.total','population.total','population.free','city.actions']) fields.add(f);
      }
      let mask = 0n;
      for (const [i,g] of goals.entries()) {
        if (!fields.has(g.field) || (cityId && g.cityId && cityId !== g.cityId) ||
            (resource && resource !== (g.field.startsWith('wine.') ? 'wine' : g.resource)) ||
            (g.field === 'force.present' && g.arm !== s.id)) continue;
        mask |= bit(i);
      }
      if (!mask) continue;
      // Desempate conservador por filas de origen y ayudas necesarias.
      const inline = new Set(pick(goals,mask).filter(g => header &&
        ['resource.capacity','resource.production','wine.consumption'].includes(g.field))
        .map(g => g.resource ?? 'wine'));
      const work = (cityId ? 1 : cities.length) + inline.size;
      result.push({id,source:s.id,cityId,resource,mask,opens:id === open ? 0 : 1,work,
        hover:[...inline]});
    }
  }
  // Eliminar opciones dominadas antes de buscar. En caso de fallo se
  // recalcula desde cero y reaparecen las alternativas antes dominadas.
  return result.filter((a,i) => !result.some((b,j) => i !== j && (a.mask & b.mask) === a.mask &&
    (b.opens < a.opens || (b.opens === a.opens && (b.work < a.work ||
      (b.work === a.work && (a.mask !== b.mask || j < i)))))));
}

const count = bits => {
  let n = 0;
  while (bits) { bits &= bits - 1n; n++; }
  return n;
};
const compare = (a,b) => {
  for (let i=0; i<a.length; i++) if (a[i] !== b[i]) return a[i]-b[i];
  return 0;
};
const score = rows => [rows.reduce((n,r) => n+r.opens,0),rows.length,rows.reduce((n,r) => n+r.work,0)];

// Aprovechar primero lo abierto. Si el presupuesto no basta, favorecer los
// datos urgentes y después el número de campos distintos de la misma lectura.
function greedy(rows,left,urgent,budget) {
  const result = [];
  while (left) {
    const gain = r => [r.opens, -count(r.mask & left & urgent), -count(r.mask & left), r.work];
    const next = rows.filter(r => r.opens <= budget && any(r.mask,left))
      .sort((a,b) => compare(gain(a),gain(b)) || a.id.localeCompare(b.id))[0];
    if (!next) break;
    result.push(next);
    budget -= next.opens;
    left &= ~next.mask;
  }
  return {result,left};
}

function cover(rows,needed,urgent,limit) {
  let best = greedy(rows,needed,urgent,Infinity).result;
  let bestScore = score(best), nodes = 0;
  function search(left,chosen,cost) {
    if (++nodes > limit) return;
    if (!left) {
      const rank = score(chosen);
      if (compare(rank,bestScore) < 0) {best = chosen; bestScore = rank;}
      return;
    }
    if (cost > bestScore[0] || (cost === bestScore[0] && chosen.length >= bestScore[1])) return;
    // Toda solución debe incluir al menos una vista para el dato más escaso.
    let options;
    for (let m = left; m; m &= m-1n) {
      const first = m & -m;
      const choices = rows.filter(r => any(r.mask,first));
      if (!options || choices.length < options.length) options = choices;
      if (options.length === 1) break;
    }
    for (const r of options.sort((a,b) => a.opens-b.opens || count(b.mask & left)-count(a.mask & left))) {
      if (nodes > limit) return;
      if (cost + r.opens <= bestScore[0]) search(left & ~r.mask,[...chosen,r],cost+r.opens);
    }
  }
  search(needed,[],0);
  return {best,exact:nodes <= limit,cost:bestScore[0]};
}

export function chooseViews({cityIds,goals,premium = false,open = null,attempted = [],
  budget = Infinity,searchLimit = 20000}) {
  const cities = [...new Set(cityIds.map(key))];
  if (!cities.length || cities.length !== cityIds.length || typeof premium !== 'boolean' ||
      (budget !== Infinity && (!Number.isSafeInteger(budget) || budget < 0)) ||
      !Number.isSafeInteger(searchLimit) || searchLimit < 0) throw new RangeError('Visita inválida');
  const wants = distinct(goals,cities);
  const rows = candidates(cities,wants,{premium,open,attempted});
  const all = bit(wants.length) - 1n;
  const urgent = wants.reduce((m,g,i) => g.urgent ? m | bit(i) : m,0n);
  const possible = rows.reduce((m,r) => m | r.mask,0n);
  const {best,exact,cost} = cover(rows,possible,urgent,searchLimit);
  const within = cost <= budget;
  // Lo que ya está delante se lee primero incluso si las siguientes vistas
  // podrían cubrir el mismo dato. No aumenta el número de aperturas.
  const active = rows.find(r => !r.opens);
  const choices = active && !best.includes(active) ? [active,...best] : best;
  const {result,left} = greedy(within ? choices : rows,possible,urgent,budget);
  let outstanding = all;
  const views = result.map(({mask,work,...view}) => {
    const targets = pick(wants,outstanding & mask);
    outstanding &= ~mask;
    return {...view,targets};
  });
  return {method:within && exact ? 'exact' : 'greedy', opens:score(result)[0],
    views, deferred:pick(wants,left), unsupported:pick(wants,all & ~possible)};
}

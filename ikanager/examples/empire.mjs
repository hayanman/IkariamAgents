// H1.5.5.1 · Inventario sintético. Se puede ejecutar sin juego ni red.
import assert from 'node:assert/strict';
import {openLedger} from '../src/store.mjs';
import {resources} from '../src/catalog.mjs';
import {planGaps} from '../src/empire.mjs';

const ledger = openLedger(':memory:');
const account = {worldId:'mundo-ejemplo',accountId:'cuenta-ejemplo'};
const cityIds = [...'ABCDEFGHI'];
const local = ['marble','crystal','wine','sulfur','marble','crystal','wine','sulfur','marble'];
const productionByCity = Object.fromEntries(cityIds.map((id,i)=>[id,['wood',local[i]]]));
const at = m => new Date(Date.parse('2026-03-01T10:00:00Z')+m*60000).toISOString().replace('.000Z','Z');

function observe(resource,minute) {
  const t = at(minute);
  const cities = cityIds.map((id,i) => {
    const row = {id,stocks:{[resource]:1000*(i+1)+minute},field_times:{['stocks.'+resource]:t}};
    if (productionByCity[id].includes(resource)) {
      row.production_per_hour = {[resource]:100+i};
      row.field_times['production_per_hour.'+resource] = t;
    }
    if (resource === 'wine') {
      row.wine_consumption_per_hour = 60;
      row.field_times.wine_consumption_per_hour = t;
    }
    return row;
  });
  return ledger.observations.capture(account,{...account,source:'ejemplo',captureId:resource+'-'+minute,
    cities,recordedAt:t});
}

function show(label,validFrom) {
  // Una ejecución SQL por consulta. El plan se calcula sobre la respuesta en memoria.
  const snapshot = ledger.empire.read({account,cityIds,knownAt:at(30),validFrom,productionByCity});
  const plan = planGaps(snapshot,{premium:true});
  const summary = {counts:snapshot.counts,oldest:snapshot.oldest,newest:snapshot.newest,
    views:plan.views.map(v=>v.id)};
  console.log(label,JSON.stringify(summary));
  return {counts:snapshot.counts,opens:plan.opens};
}

try {
  for (const cityId of cityIds) ledger.saveCity({...account,cityId,name:'Ciudad '+cityId});
  assert.equal(show('Sin lecturas',at(0)).opens,5);
  for (const [i,r] of resources.entries()) observe(r,i);
  observe('wine',25);
  const all = show('Desde las 10:00',at(0));
  assert.equal(all.counts.observed,72);
  assert.equal(all.opens,0);
  const recent = show('Desde las 10:25',at(25));
  assert.equal(recent.counts.observed,20);
  assert.equal(recent.counts.stale,52);
  assert.equal(recent.opens,4);
} finally {
  ledger.close();
}

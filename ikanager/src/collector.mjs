// H1.5.5.2 · Se comparte una instancia por pestaña, mundo y cuenta.
// El adaptador solo devuelve celdas visibles. Sin navegador, red ni modelo aquí.
import {resources} from './catalog.mjs';
import {planGaps} from './empire.mjs';
import {key} from './observations.mjs';
import {amount,cityPage,labels} from './readings.mjs';
import {visibleMaterialPage} from './visible-material.mjs';
import {utc} from './wine.mjs';

const identity = g => JSON.stringify([g.cityId,g.field,g.resource ?? null]);
function differences(snapshot,previous) {
  if (previous.worldId !== snapshot.worldId || previous.accountId !== snapshot.accountId ||
      previous.knownAt > snapshot.knownAt) throw new Error('Cortes incompatibles');
  const before = new Map(previous.fields.map(f=>[identity(f),f]));
  if (before.size !== snapshot.fields.length) throw new Error('Perfil distinto');
  const changes = [];
  for (const f of snapshot.fields) {
    const old = before.get(identity(f));
    if (!old) throw new Error('Perfil distinto');
    // La edad se comprueba antes de omitir valores iguales. Un dato que ha
    // caducado o entrado en conflicto sigue siendo una incidencia.
    if (f.status !== old.status || f.value !== old.value)
      changes.push({before:old,after:f});
  }
  return changes;
}

// Salida opcional para una pregunta que sí requiere cifras. Mantener el ID de
// cada ciudad. Una hora común se escribe una vez solo si todas coinciden.
export function stockBrief(snapshot,resource,{cityId=null,previous=null}={}) {
  if (!resources.includes(resource) || (cityId!==null && !snapshot.cityIds.includes(cityId)))
    throw new Error('Serie ajena al inventario');
  const pairs=previous ? differences(snapshot,previous) : snapshot.fields.map(after=>({after}));
  const rows=pairs.filter(({after:f})=>f.field==='resource.stock' && f.resource===resource &&
    (cityId===null || cityId===f.cityId));
  const times=new Set(rows.map(({after})=>after.observedAt));
  const answer={recurso:labels[resource]};
  if (previous) {
    answer.desde=previous.knownAt;
    const unavailable=snapshot.fields.filter(f=>f.field==='resource.stock' && f.resource===resource &&
      (cityId===null || cityId===f.cityId) && f.status!=='observed').length;
    if (unavailable) answer.sinSaldoVigente=unavailable;
  }
  if (times.size===1) answer.observado=rows[0].after.observedAt;
  const value=f=>f.status==='observed'?f.value:f.status;
  answer[previous?'cambios':'saldos']=Object.fromEntries(rows.map(({before,after})=>{
    const data=before?[value(before),value(after)]:value(after);
    return [after.cityId,times.size===1?data:{dato:data,observado:after.observedAt}];
  }));
  return answer;
}

function prepare(input) {
  const account = {worldId:key(input.account.worldId),accountId:key(input.account.accountId)};
  const cityIds = input.cityIds.map(key);
  if (!cityIds.length || new Set(cityIds).size !== cityIds.length) throw new Error('Ciudades inválidas');
  return {account,cityIds,productionByCity:structuredClone(input.productionByCity ?? {}),
    includeCapacity:input.includeCapacity ?? false};
}

export function createCollector(ledger,input) {
  const profile = prepare(input);
  const {account,cityIds} = profile;
  const views = new Map();
  for (const r of resources) views.set('material:'+r,{resource:r});
  for (const cityId of cityIds) for (const type of ['city','port'])
    views.set(type+':'+encodeURIComponent(cityId),{cityId});
  let pending = null;

  function prepareCapture(view,revision,payload) {
    key(revision);
    if (!views.has(view)) throw new Error('Vista sin lector');
    const {worldId,accountId,observedAt,recordedAt,proof,settled,report,previous} = payload;
    if (worldId !== account.worldId || accountId !== account.accountId ||
        payload.view !== view || payload.revision !== revision) throw new Error('Identidad sin verificar');
    if (proof === 'retained') return null;
    const {cityId,resource} = views.get(view);
    if (settled !== true || !['opened','filter'].includes(proof) ||
        utc(observedAt) > utc(recordedAt)) throw new Error('Renovación sin verificar');
    const captureId = JSON.stringify(['collector.v1',view,revision]);
    const context = {...account,captureId,observedAt,recordedAt,settled};
    let page, controls = {};
    if (resource) {
      page = visibleMaterialPage(report,{...context,cityIds,requested:resource,
        switched:proof==='filter',previous});
      controls = {transit:amount(report.transit),
        total:amount(String(report.total).endsWith('M')?report.exact:report.total)};
    } else {
      if (proof!=='opened' || report.cityId!==cityId || report.activeCityId!==cityId)
        throw new Error('Cabecera ajena');
      page = cityPage({...context,cityId,activeCityId:report.activeCityId,cells:report.cells});
    }
    return {page,controls};
  }

  function accept(view,revision,payload) {
    const item = prepareCapture(view,revision,payload);
    if (!item) return {status:'retained',inserted:0,duplicates:0,skipped:0};
    const result = ledger.observations.capture(account,item.page,item.controls);
    return {status:result.inserted?'saved':'repeated',recordedAt:item.page.recordedAt,...result};
  }

  function captureBatch(samples) {
    if (pending) throw new Error('Pestaña ocupada');
    const entries = samples.map(s => prepareCapture(s.view,s.revision,s)).filter(Boolean);
    const results = entries.length ? ledger.observations.captureBatch(account,entries) : [];
    return {retained:samples.length-entries.length,
      inserted:results.reduce((n,r)=>n+r.inserted,0),
      duplicates:results.reduce((n,r)=>n+r.duplicates,0)};
  }

  // Una revisión identifica la apertura o el cambio de filtro, no cada llamada
  // de un módulo. No se pisan dos vistas que comparten la misma pestaña.
  function capture({view,revision},read) {
    key(revision);
    if (!views.has(view) || typeof read !== 'function') throw new Error('Vista sin lector');
    if (pending) {
      if (pending.view===view && pending.revision===revision) return pending.promise;
      throw new Error('Pestaña ocupada');
    }
    const promise = Promise.resolve().then(()=>read({view,revision}))
      .then(data=>accept(view,revision,data)).finally(()=>{pending=null;});
    pending = {view,revision,promise};
    return promise;
  }

  // Mantener estos objetos en el programa. Solo brief circula por defecto.
  function inspect({knownAt,validFrom,premium=false,open=null,budget=Infinity,attempted=[]},previous=null) {
    const snapshot = ledger.empire.read({...profile,knownAt,validFrom});
    const plan = planGaps(snapshot,{open,premium,budget,attempted});
    const changes = previous ? differences(snapshot,previous) : null;
    const {observed,stale,conflict,missing} = snapshot.counts;
    const first = plan.views[0];
    const brief = {
      estado:conflict?'conflicto':snapshot.complete?'completo':first?'revisar':'pendiente',
      vigentes:observed,objetivo:snapshot.fields.length,
      edadMaxSeg:snapshot.oldest?(Date.parse(knownAt)-Date.parse(snapshot.oldest))/1000:null
    };
    if (stale) brief.caducados=stale;
    if (snapshot.counts.review) brief.saldosPorRevisar=snapshot.counts.review;
    if (ledger.shipments?.review(account,knownAt).pendingSessions?.length) {
      brief.revisarEnvios=true;
      if (brief.estado==='completo') brief.estado='revisar';
    }
    if (missing) brief.ausentes=missing;
    if (conflict) brief.conflictos=conflict;
    if (changes) brief.cambios=changes.length;
    if (first) {
      // No filtrar identificadores de ciudades, nombres o datos de navegación.
      brief.siguiente=first.resource ? first.id : first.source;
      brief.aperturas=plan.opens;
    }
    if (plan.unsupported.length+plan.deferred.length)
      brief.sinCubrir=plan.unsupported.length+plan.deferred.length;
    return {snapshot,plan,changes,brief};
  }

  // El consumidor debe decidir si entra a otra vista. Aquí solo se lee la
  // que esté delante y resulte necesaria. Una operación externa puede llamar
  // a capture directamente para aportar datos incidentales de su cabecera.
  async function collectVisible(query,revision,read,previous=null) {
    const current = inspect(query,previous);
    const first = current.plan.views[0];
    if (!first || first.id!==query.open) return current.brief;
    const result = await capture({view:first.id,revision},read);
    // Informar del resultado posterior a la escritura. El reloj de la visita
    // puede avanzar, pero la fecha mínima de cada ronda permanece fija.
    const knownAt = result.recordedAt && result.recordedAt>query.knownAt ? result.recordedAt : query.knownAt;
    const attempted = [...(query.attempted ?? []),first.id];
    const next = inspect({...query,knownAt,attempted},previous);
    return {...next.brief,lectura:result.status,insertados:result.inserted};
  }

  return {capture,captureBatch,inspect,collectVisible,brief:(query,previous)=>inspect(query,previous).brief};
}

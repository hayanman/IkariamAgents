// H3.1 · Un único camino de decisión para las escrituras y la reconstrucción.
// No se entrega ningún simulador de transporte a este módulo.
import {isDeepStrictEqual as same} from 'node:util';
import {scopeOf} from './shipment-events.mjs';
import {key} from './observations.mjs';
import {fields,cargoOf} from './operation-intent.mjs';
import {resources} from './catalog.mjs';
import {check,units} from './trade-balance.mjs';
import {utc} from './wine.mjs';
import {offlineBook} from './reservations.mjs';
import {decideAttempt,nextStep} from './attempts.mjs';
import {digest} from './session-recovery.mjs';
import {asReading,dependency,wineAmount,seriesRow} from './offline-inventory.mjs';
import {beginRound,withdrawRound,submit,showRound} from './offline-round.mjs';

export const MODEL='offline.wine.v1';
export const COPY='copy.offline.wine.v1';
export const CARGO='offline.cargo.v1';
export const CARGO_COPY='copy.offline.cargo.v1';

export function clean(input) {
  const value=structuredClone(input);
  check(same(value,JSON.parse(JSON.stringify(value))),'Se requieren datos JSON');
  return value;
}

export function start(seed,scope) {
  fields(seed,['model','scope','journalId','rules']);
  fields(scope,['worldId','accountId','scenarioId']);
  scopeOf(scope);
  key(scope.scenarioId);
  check(seed.model===(seed.rules?.resources?CARGO:MODEL)&&same(seed.scope,scope),
    'Formato, cuenta o escenario incorrecto');
  const {rules,journalId}=seed;
  fields(rules,['version','maxAgeSeconds','mode','floors','resources']);
  key(rules.version);
  const names=rules.resources===undefined?['wine']:rules.resources;
  check(Array.isArray(names)&&names.length&&new Set(names).size===names.length&&
    names.every(n=>resources.includes(n)),'Materiales de inventario inválidos');
  if(rules.floors!==undefined) {
    check(Array.isArray(rules.floors),'Mínimos por ciudad incorrectos');
    const seen=new Set();
    for(const row of rules.floors) {
      fields(row,['cityId','units','resource']);
      const resource=row.resource===undefined?'wine':row.resource;
      const id=JSON.stringify([key(row.cityId),resource]);
      check(names.includes(resource)&&!seen.has(id),'Mínimo duplicado o incompatible');
      units(row.units);
      seen.add(id);
    }
  }
  check(['peace','war'].includes(rules.mode)&&units(rules.maxAgeSeconds)>0,'Reglas incompatibles');
  const hash=digest(seed.model,JSON.stringify(seed));
  return {seed,scope,rules,journalId:key(journalId),seq:0,hash,hashes:[hash],entries:[],
    requests:new Map(),receipts:new Map(),book:null,round:null,deferred:new Map(),outcomes:new Map()};
}

function id(type,r) {
  const k=(...parts)=>JSON.stringify([type,...parts.map(key)]);
  switch(type) {
    case 'capture':return k(r.source,r.captureId);
    case 'propose':return k(r.eventId);
    case 'reserve':return k(r.reservationId);
    case 'beginRound':case 'withdrawRound':return k(r.roundId);
    case 'attempt':return k(r.attemptId);
    case 'evidence':return k(r.fact.source,r.fact.evidenceId);
    default:throw new RangeError('Cambio desconocido');
  }
}

function apply(state,tables,type,r,at) {
  const {scope,book,receipts}=state;
  if(type==='capture') {
    const rows=tables.capture(scope,r,state.rules.resources);
    const reading=asReading(state,r,rows);
    if(book)book.refresh(reading);
    else state.book=offlineBook(scope,reading,state.deferred);
    state.page=r;
    state.rows=rows;
    return {captureId:r.captureId,source:r.source,recordedAt:at,version:reading.version};
  }
  check(book,'Se requiere una captura inicial');
  const view=book.review(at);
  if(type==='propose') {
    check(r.kind==='propose'&&r.stateVersion===String(view.version)&&
      r.rulesVersion===view.rulesVersion,'Versión de propuesta incorrecta');
    if(state.rules.resources)check(Object.keys(cargoOf(r.intent)).every(x=>state.rules.resources.includes(x)),
      'Material ajeno al escenario');
    else wineAmount(r.intent);
    return book.record(r);
  }
  if(type==='beginRound')return beginRound(state,view,r);
  if(type==='withdrawRound')return withdrawRound(state,r);
  if(type==='reserve') {
    const op=view.operations.find(o=>o.operationId===r.operationId);
    check(op,'Operación desconocida');
    if(r.roundId!==undefined)return submit(state,view,r);
    check(!state.round&&!state.deferred.has(op.operationId),'Se requiere la ronda de prioridad');
    const reason=dependency(state,op.intent,at);
    if(reason)return {accepted:false,reason,reservationId:r.reservationId,version:view.version};
    return book.reserveBatch([r])[0];
  }
  if(type==='evidence') {
    check(r.kind==='evidence','Solo se admite evidencia');
    const result=book.record(r);
    // Las búsquedas y rechazos son hechos de H2, sin efecto físico en H1.
    if(!['rejection','search'].includes(r.fact.kind))
      tables.evidence(scope,{...r.fact,recordedAt:at});
    return result;
  }
  check(type==='attempt','Cambio desconocido');
  const op=view.operations.find(o=>o.operationId===r.operationId);
  if(op?.status==='reserved') {
    const reason=dependency(state,op.intent,at);
    if(reason)return {outcome:'blocked',reason};
  }
  const decision=decideAttempt(book,receipts,r,at);
  if(decision.outcome==='blocked'&&op?.status==='proposed') {
    showRound(state,view);
    if(op.status!=='proposed')return {...decision,status:op.status,next:op.next};
  }
  if(decision.outcome==='started'){
    const {originId,destinationId}=r.intent;
    tables.evidence(scope,{kind:'attempt',source:'ikanager',evidenceId:r.eventId,
      caseId:r.attemptId,originId,destinationId,cargo:decision.receipt.cargo,observedAt:at,recordedAt:at});
  }
  return decision;
}

// Un reintento no avanza ni el cursor ni el reloj original del dato.
export function change(state,tables,type,request,at) {
  const requestId=id(type,request);
  utc(at);
  if(type!=='attempt')check(request.recordedAt===at,'Hora de registro incompatible');
  const old=state.requests.get(requestId);
  if(old) {
    if(type==='attempt')return {result:decideAttempt(state.book,state.receipts,request,at)};
    const comparable=type==='capture'||type==='evidence'?
      {...request,recordedAt:old.recordedAt}:request;
    if(type==='evidence') {
      // La identidad es la de la prueba de origen. Otro registro puede
      // traerla de nuevo, pero no apropiarse de una clave ya guardada.
      const eventId=key(request.eventId);
      check(utc(request.fact.observedAt)<=at,'Registro anterior a la observación');
      if(eventId!==old.request.eventId)
        check(!state.entries.some(e=>e.request.eventId===eventId),'Clave de evento reutilizada');
      comparable.eventId=old.request.eventId;
    }
    check(same(comparable,old.request),'Clave reutilizada con otro contenido');
    return {result:type==='reserve'?state.outcomes.get(request.reservationId)??old.result:old.result};
  }
  check(!state.seq||at>=state.entries.at(-1).recordedAt,'Registro anterior al último cambio');
  const pending=state.round;
  const result=apply(state,tables,type,request,at);
  if(type==='attempt'&&result.outcome!=='started')return {result};
  const view=state.book.review(at);
  const entry={seq:state.seq+1,type,requestId,request,recordedAt:at,
    version:view.version,rulesVersion:view.rulesVersion,result};
  // El cierre acredita también la decisión de quienes llegaron antes.
  if(pending&&!state.round)
    entry.settlement=pending.requests.map(r=>state.outcomes.get(r.reservationId));
  tables.commitments(view.commitments);
  state.seq=entry.seq;
  state.hash=digest(state.hash,JSON.stringify(entry));
  state.hashes.push(state.hash);
  state.requests.set(requestId,entry);
  state.entries.push(entry);
  return {entry,result};
}

export function review(state,at) {
  check(state.book,'Se requiere una captura inicial');
  check(utc(at)>=state.entries.at(-1).recordedAt,'Consulta anterior al último cambio');
  const view=state.book.review(at);
  for(const row of view.balances) {
    const capacity=seriesRow(state,row.cityId,row.resource).capacity;
    row.spaceFresh=row.fresh&&Date.parse(at)-Date.parse(capacity.observedAt)<state.rules.maxAgeSeconds*1000;
  }
  for(const op of view.operations) {
    if(op.status==='reserved')op.revalidate=dependency(state,op.intent,at)??op.revalidate;
    op.next=nextStep(op);
    op.attemptReceipt=state.receipts.get(op.attemptId)??null;
  }
  showRound(state,view);
  return {...view,sequence:state.seq,journalId:state.journalId,checksum:state.hash,
    scenarioId:state.scope.scenarioId,reading:state.page,observations:state.rows,
    rules:state.rules,model:state.seed.model};
}

export function brief(view) {
  const {scenarioId,sequence,attempts,deliveries,commitments,operations}=view;
  return {status:'historical',canWrite:false,scenarioId,sequence,attempts,deliveries,commitments,
    operations:operations.map(({operationId,attemptId,status,blockDuplicate,evidence,nextCheck})=>
      ({operationId,attemptId,status,blockDuplicate,evidence,
        evidenceNeeded:['unknown','review','sent'].includes(status)?nextCheck:null}))};
}

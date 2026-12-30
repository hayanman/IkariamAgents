// H2.2 · Escritor único en memoria. H2.1 aporta la identidad y las pruebas.
import {isDeepStrictEqual as same} from 'node:util';
import {scopeOf} from './shipment-events.mjs';
import {key} from './observations.mjs';
import {fields,shipmentIntents} from './operation-intent.mjs';
import {operationBook} from './operations.mjs';
import {add,byId,check,comparePriority,score,units} from './trade-balance.mjs';
import {validateReading,project,impediment} from './reservation-balance.mjs';
import {reconcileFleet} from './merchant-fleet.mjs';
import {utc} from './wine.mjs';

export const RESERVATIONS='reservations.transport.v1';
function copy(value) {
  const clean=structuredClone(value);
  check(same(clean,JSON.parse(JSON.stringify(clean))),'Se requieren datos JSON reproducibles');
  return clean;
}

// Los rangos pertenecen a la propuesta, nunca a quien pide la reserva.
export function plannedLoads(plan) {
  return shipmentIntents(plan).map((intent,i)=>({intent,
    ranks:plan.voyages[i].lines.map(({kind,basePriority})=>({kind,basePriority}))}));
}
function priority({ranks},mode) {
  const scores=ranks.map(({kind,basePriority})=>score(kind,basePriority,mode));
  // Una carga mixta no puede ganar prioridad con una línea militar añadida.
  return scores.sort(comparePriority).at(-1);
}

export function reservationBook(account,opening) {
  return makeBook(account,opening);
}

// H3 conserva las rondas en su propio diario. El formato de copia H2 no
// admite rondas ni excepciones a la versión de la propuesta.
export function offlineBook(account,opening,deferred) {
  check(deferred instanceof Map,'Falta el registro de aplazamientos');
  return makeBook(account,opening,deferred);
}

function makeBook(account,opening,deferred) {
  const scope=scopeOf(account),policies=new Map(),events=new Map(),decisions=new Map();
  let log=operationBook(scope),reading=copy(opening);
  validateReading(scope,reading,[]);
  const initial=reading,history=[];
  let {version,recordedAt:clock}=reading;
  const ordered=at=>check(utc(at)>=clock,'Corte anterior al último cambio');

  function refresh(input) {
    const s=copy(input);
    ordered(s.recordedAt);
    check(s.version===add(version,1),'Versión de lectura incorrecta');
    validateReading(scope,s,log.review(s.recordedAt).operations);
    const update=reconcileFleet(reading.fleet,s.fleet,reading.refreshBy);
    for(const b of s.balances) {
      const old=reading.balances.find(r=>b.cityId===r.cityId&&b.resource===r.resource);
      check(!old||b.observedAt>=old.observedAt,'El saldo retrocede');
    }
    // Guardar el original permite reconstruir la decisión sin modificar la evidencia.
    reading={...s,...update};
    version=s.version;
    clock=s.recordedAt;
    history.push({kind:'refresh',reading:s});
    return version;
  }

  function review(at) {
    ordered(at);
    const {operations,attempts,deliveries}=log.review(at);
    const {rulesVersion,mode}=reading;
    const view={model:RESERVATIONS,...scope,knownAt:at,version,rulesVersion,mode,
      ...project(reading,operations,at),operations,attempts,deliveries};
    for(const op of operations) {
      const policy=policies.get(op.operationId);
      Object.assign(op,priority(policy,mode));
      if(policy.slot!==undefined)op.slot=policy.slot;
      if(op.reservationId)op.reservation=structuredClone(decisions.get(op.reservationId).result);
      if(op.status==='reserved') {
        const receipt=op.reservation;
        op.revalidate=receipt.perShip!==view.fleet.perShip?'replan_load':
          receipt.mode!==mode?'priority_changed':impediment(view,op,true);
      }
    }
    return view;
  }

  function record(input) {
    const e=copy(input);
    check(['propose','cancel','attempt','evidence'].includes(e.kind),'Reservar mediante reserveBatch');
    if(events.has(key(e.eventId))) {
      check(same(events.get(e.eventId),e),'Clave de evento reutilizada');
      return {eventId:e.eventId,inserted:false};
    }
    ordered(e.recordedAt);
    const {ranks,slot,...base}=e;
    if(e.kind==='propose') {
      if(slot!==undefined)key(slot);
      check(Array.isArray(ranks)&&ranks.length===base.intent?.lines?.length,'Falta prioridad por línea');
      for(const row of ranks) {
        fields(row,['kind','basePriority']);
        score(row.kind,row.basePriority,reading.mode);
      }
    } else {
      check(ranks===undefined&&slot===undefined,'La prioridad y la parcela se fijan al proponer');
      if(e.kind==='attempt') {
        const op=review(e.recordedAt).operations.find(o=>o.operationId===e.operationId);
        check(op?.status==='reserved'&&!op.revalidate,op?.revalidate??'Reserva inactiva');
      }
    }
    const next=e.kind==='propose'?version:add(version,1);
    const result=log.record(base);
    if(e.kind==='propose')policies.set(e.operationId,{ranks,slot,version});
    events.set(e.eventId,e);
    history.push(e);
    clock=e.recordedAt;
    version=next;
    return result;
  }

  function allocate(inputs,roundVersion) {
    const round=roundVersion!==undefined;
    if(round)check(units(roundVersion)===version,'Versión de ronda incorrecta');
    const batch=copy(inputs);
    check(Array.isArray(batch)&&batch.length,'Lote de reserva vacío');
    const requests=new Map(),pending=[];
    for(const r of batch) {
      fields(r,['eventId','operationId','proposalId','reservationId','recordedAt','originId','destinationId','slot']);
      for(const id of [r.eventId,r.operationId,r.proposalId,r.reservationId,r.originId,r.destinationId])key(id);
      if(r.slot!==undefined)key(r.slot);
      utc(r.recordedAt);
      const old=decisions.get(r.reservationId)?.request??requests.get(r.reservationId);
      if(old) {
        check(same(old,r),'Clave de reserva reutilizada con otros datos');
        continue;
      }
      ordered(r.recordedAt);
      check(!pending.length||r.recordedAt===pending[0].recordedAt,'Lote con distintos instantes');
      requests.set(r.reservationId,r);
      pending.push(r);
    }
    if(pending.length) {
      const at=pending[0].recordedAt,view=review(at);
      const ops=new Map(view.operations.map(o=>[o.operationId,o]));
      for(const r of pending)check(ops.has(r.operationId),'Propuesta desconocida');
      pending.sort((a,b)=>{
        const x=ops.get(a.operationId),y=ops.get(b.operationId);
        return comparePriority(x,y)||byId(x.expiresAt,y.expiresAt)||byId(x.operationId,y.operationId)||
          byId(a.reservationId,b.reservationId);
      });
      // H2 compara cada solicitud con la versión vigente. En una ronda H3
      // se parte de la misma versión para todos y se recalcula lo que queda.
      const draft=operationBook(scope,log.snapshot()),results=[];
      let next=version;
      for(const r of pending) {
        const {originId,destinationId,slot,...event}=r;
        const op=ops.get(r.operationId),policy=policies.get(r.operationId);
        // Cada adjudicación de la ronda reduce los tres presupuestos de la
        // siguiente solicitud. Las reglas y la versión de apertura no cambian.
        const remaining=round&&next!==version?
          {...view,...project(reading,draft.review(at).operations,at)}:view;
        const validVersion=op.stateVersion===String(policy.version)&&
          (round?policy.version===roundVersion||deferred.has(op.operationId):policy.version===next);
        const reason=op.proposalId!==r.proposalId?'proposal_changed':
          op.status!=='proposed'?'inactive':
          !validVersion?'version_conflict':
          originId!==op.intent.originId?'origin_changed':
          destinationId!==op.intent.destinationId?'destination_changed':
          slot!==policy.slot?'slot_changed':impediment(remaining,op);
        if(!reason) {
          draft.record({kind:'reserve',...event});
          next=add(next,1);
        }
        const result={operationId:op.operationId,reservationId:r.reservationId,accepted:!reason,reason,
          recordedAt:at,fleetObservedAt:view.fleet.observedAt,availableShips:remaining.fleet.availableShips,
          version:next,priority:op.priority,mode:reading.mode,perShip:view.fleet.perShip,
          ships:reason?0:op.intent.ships,cargo:reason?{}:op.cargo};
        results.push({request:r,result});
      }
      for(const decision of results)decisions.set(decision.request.reservationId,decision);
      log=draft;
      clock=at;
      version=next;
      history.push({kind:'batch',requests:pending});
    }
    return structuredClone(batch.map(r=>decisions.get(r.reservationId).result));
  }

  const snapshot=()=>structuredClone({model:RESERVATIONS,opening:initial,history});
  const book={record,reserveBatch:inputs=>allocate(inputs),review,refresh};
  return deferred?{...book,reserveRound:(inputs,v)=>allocate(inputs,units(v))}:{...book,snapshot};
}

// Reproducir decisiones sobre lecturas originales, sin confiar en saldos
// ni resultados de reserva precalculados.
export function restoreReservations(account,saved) {
  fields(saved,['model','opening','history']);
  check(saved.model===RESERVATIONS&&Array.isArray(saved.history),'Formato de reservas incorrecto');
  const book=reservationBook(account,saved.opening);
  for(const entry of saved.history) {
    if(entry.kind==='refresh') {
      fields(entry,['kind','reading']);
      book.refresh(entry.reading);
    } else if(entry.kind==='batch') {
      fields(entry,['kind','requests']);
      book.reserveBatch(entry.requests);
    } else book.record(entry);
  }
  check(same(book.snapshot(),saved),'Historial de reservas no reproducible');
  return book;
}

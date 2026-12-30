// H3.4 · Los participantes se conocen antes de que los procesos pidan la reserva.
// El historial es la única fuente de la cola, de los recibos y de los aplazamientos.
import {fields} from './operation-intent.mjs';
import {key} from './observations.mjs';
import {check,units} from './trade-balance.mjs';
import {dependency} from './offline-inventory.mjs';

export function beginRound(state,view,r) {
  fields(r,['roundId','operationIds','expectedVersion','recordedAt']);
  const {operationIds:ids,roundId,expectedVersion}=r;
  key(roundId);
  check(!state.round,'Ya hay una ronda abierta');
  check(units(expectedVersion)===view.version,'Versión de ronda incorrecta');
  check(Array.isArray(ids)&&ids.length&&new Set(ids).size===ids.length,'Participantes incorrectos');
  for(const id of ids) {
    key(id);
    const op=view.operations.find(x=>x.operationId===id);
    check(op?.status==='proposed','La operación debe seguir propuesta');
    check(op.stateVersion===String(view.version)||state.deferred.has(id),'Replanificar la propuesta');
  }
  state.round={roundId,operationIds:ids,expectedVersion,requests:[]};
  return {roundId,status:'open',version:expectedVersion};
}

function defer(state,request,reason,detail={}) {
  const {roundId,operationId,reservationId}=request;
  const result={roundId,operationId,reservationId,accepted:false,status:'deferred',
    reason,ships:0,cargo:{},...detail};
  state.deferred.set(operationId,result);
  state.outcomes.set(reservationId,result);
}

export function withdrawRound(state,r) {
  fields(r,['roundId','recordedAt']);
  check(state.round?.roundId===key(r.roundId),'Ronda desconocida');
  for(const request of state.round.requests)defer(state,request,'round_withdrawn');
  state.round=null;
  return {roundId:r.roundId,status:'withdrawn'};
}

// Recibir una solicitud no consume stock. El último participante provoca una
// sola asignación bajo el bloqueo del diario y con el reloj de cierre.
export function submit(state,view,r) {
  fields(r,['roundId','operationId','eventId','proposalId','reservationId','recordedAt',
    'originId','destinationId','slot']);
  const {roundId,operationId,reservationId,recordedAt}=r,round=state.round;
  check(round?.roundId===key(roundId)&&round.operationIds.includes(operationId),'Fuera de la ronda');
  const op=view.operations.find(x=>x.operationId===operationId);
  check(op.proposalId===r.proposalId&&op.intent.originId===r.originId&&
    op.intent.destinationId===r.destinationId&&op.slot===r.slot,'Propuesta o ruta distinta');
  check(!round.requests.some(q=>q.operationId===operationId),'Solicitud ya presentada');
  key(r.eventId);
  check(!state.entries.some(e=>e.request.eventId===r.eventId),'Clave de evento reutilizada');
  round.requests.push(r);
  const queued={roundId,operationId,reservationId,status:'queued',accepted:false};
  state.outcomes.set(reservationId,queued);
  if(round.requests.length<round.operationIds.length)return queued;

  const eligible=[];
  for(const request of round.requests) {
    const current=view.operations.find(x=>x.operationId===request.operationId);
    const reason=current.status!=='proposed'?'inactive':
      view.version!==round.expectedVersion?'version_conflict':dependency(state,current.intent,recordedAt);
    if(reason)defer(state,request,reason,{version:view.version,expectedVersion:round.expectedVersion,
      versionConflict:reason==='version_conflict'});
    else {
      const {roundId:group,...rest}=request;
      eligible.push({...rest,recordedAt});
    }
  }
  if(eligible.length) {
    // H2 ordena por prioridad efectiva, prioridad base, caducidad e identidad.
    const results=state.book.reserveRound(eligible,round.expectedVersion);
    for(const result of results) {
      const id=result.operationId;
      if(result.accepted) {
        state.deferred.delete(id);
        state.outcomes.set(result.reservationId,{...result,roundId,status:'reserved'});
      } else {
        const conflict=result.version!==round.expectedVersion;
        defer(state,{roundId,...result},result.reason,{version:result.version,
          expectedVersion:round.expectedVersion,versionConflict:conflict,priority:result.priority});
      }
    }
  }
  state.round=null;
  return state.outcomes.get(reservationId);
}

export function showRound(state,view) {
  const round=state.round;
  if(round)view.round={roundId:round.roundId,expectedVersion:round.expectedVersion,
    participants:round.operationIds,submitted:round.requests.map(r=>r.operationId)};
  for(const op of view.operations) {
    if(op.status!=='proposed')continue;
    const queued=round?.requests.find(r=>r.operationId===op.operationId);
    const pending=state.deferred.get(op.operationId);
    if(queued) {
      op.status='queued';
      op.next='await_round';
    } else if(pending) {
      op.status='deferred';
      op.deferral=pending;
      op.next='revalidate';
    }
  }
}

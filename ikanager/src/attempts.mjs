// H2.3 · Decisiones puras sobre la operación, sin transporte ni persistencia.
import {isDeepStrictEqual as same} from 'node:util';
import {scopeOf} from './shipment-events.mjs';
import {fields,cargoOf} from './operation-intent.mjs';
import {key} from './observations.mjs';
import {check,units} from './trade-balance.mjs';

export const ATTEMPTS='attempts.transport.v1';

// Esta orientación de lectura puede caducar. Solo el diario revalida y
// registra la decisión que permite pasar una vez al simulador.
export function nextStep(op) {
  if(op.blockedBy?.length&&!['expired','cancelled'].includes(op.status))return 'resolve_conflict';
  if(op.attemptId) {
    if(op.status==='delivered')return 'complete';
    return op.nextCheck??'resolve_conflict';
  }
  if(op.status==='reserved')return op.revalidate??'first_attempt';
  return op.status==='proposed'?'reserve':'replan';
}

export function decideAttempt(book,receipts,request,at) {
  fields(request,['worldId','accountId','operationId','proposalId','reservationId','eventId',
    'attemptId','turnId','expectedVersion','rulesVersion','slot','intent']);
  const {operationId,proposalId,reservationId,attemptId,eventId,turnId,expectedVersion,
    rulesVersion,intent,slot}=request;
  for(const id of [operationId,proposalId,reservationId,attemptId,eventId,turnId,rulesVersion])key(id);
  if(slot!==undefined)key(slot);
  units(expectedVersion);
  cargoOf(intent);
  const view=book.review(at);
  check(same(scopeOf(request),scopeOf(view)),'Intento de otra cuenta');
  const op=view.operations.find(x=>x.operationId===operationId);
  const original=receipts.get(attemptId);
  if(original) {
    check(same(original.request,request),'La clave de intento identifica otra petición');
    return {outcome:'replay',receipt:original,next:nextStep(op),status:op.status};
  }
  check(op,'Operación desconocida');
  const blocked=reason=>({outcome:'blocked',reason,status:op.status,
    next:op.status==='reserved'&&!op.revalidate?'refresh_request':nextStep(op)});
  if(op.attemptId)return blocked('already_attempted');
  if(op.status!=='reserved')return blocked('inactive');
  if(op.proposalId!==proposalId||op.reservationId!==reservationId)return blocked('reservation_changed');
  if(op.slot!==slot||!same(op.intent,intent))return blocked('transport_changed');
  if(op.revalidate)return blocked(op.revalidate);
  if(expectedVersion!==view.version)return blocked('version_conflict');
  if(rulesVersion!==view.rulesVersion)return blocked('rules_changed');

  const receipt={request,recordedAt:at,cargo:op.cargo,mode:view.mode,priority:op.priority,
    fleetObservedAt:view.fleet.observedAt,perShip:view.fleet.perShip,
    reservationVersion:op.reservation.version,expiresAt:op.expiresAt};
  const recorded=book.record({kind:'attempt',operationId,reservationId,attemptId,
    eventId,turnId,recordedAt:at});
  check(recorded.inserted,'El intento ya existe en el historial');
  receipts.set(attemptId,receipt);
  return {outcome:'started',receipt,status:'unknown',next:'identify_movement'};
}

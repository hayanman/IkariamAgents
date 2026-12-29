// H2.1 · Contrato ejecutable de transporte interno. Solo reproduce datos.
// No escribe en SQLite, no cambia saldos y no ofrece una función de envío.
import {isDeepStrictEqual as same} from 'node:util';
import {key} from './observations.mjs';
import {scopeOf,normalize} from './shipment-events.mjs';
import {transportFact,assessments} from './transport-evidence.mjs';
import {check,series} from './trade-balance.mjs';
import {utc} from './wine.mjs';
import {fields,cargoOf} from './operation-intent.mjs';

export const OPERATIONS='operations.transport.v1';
const common=['kind','eventId','recordedAt','operationId'];
const checks={proposed:'check_availability',reserved:'revalidate',unknown:'identify_movement',
  sent:'verify_receipt',review:'resolve_conflict',rejected:'refresh_and_replan'};

// El corte solo vence planes sin intento. Un corte de conexión no necesita
// su propio evento para impedir que el siguiente proceso repita la orden.
function stage(op,now) {
  if(op.attempt)return 'unknown';
  if(op.cancel)return 'cancelled';
  if(op.plan.expiresAt<=now)return 'expired';
  return op.reserve?'reserved':'proposed';
}

function propose(e,ops,proposals,parts,resolve) {
  fields(e,[...common,'proposalId','turnId','stateVersion','rulesVersion','expiresAt','intent']);
  check(!ops.has(e.operationId)&&!proposals.has(key(e.proposalId)),'Operación o propuesta ya registrada');
  key(e.stateVersion);
  key(e.rulesVersion);
  if(e.turnId!==undefined)key(e.turnId);
  check(utc(e.expiresAt)>e.recordedAt,'Propuesta caducada');
  const cargo=cargoOf(e.intent);
  const op={plan:e,cargo,predecessors:new Set()};
  const claims=[];
  for(const line of e.intent.lines) {
    const k=series(line.needId,line.resource);
    const start=line.offset,end=start+line.units;
    for(const prev of parts.get(k)??[]) {
      check(prev.total===line.total&&prev.op.plan.intent.destinationId===e.intent.destinationId,
        'La necesidad cambió de cantidad o destino');
      if(prev.start<end&&start<prev.end) {
        if(['cancelled','expired'].includes(stage(prev.op,e.recordedAt)))continue;
        const id=prev.op.attempt?.attemptId;
        check(id&&resolve().get(id)?.rejected,'Tramo ya solicitado, comprometido o entregado');
        op.predecessors.add(id);
      }
    }
    claims.push({k,start,end,total:line.total,op});
  }
  // Solo se publican las líneas si han pasado todas las comprobaciones.
  for(const claim of claims) {
    if(!parts.has(claim.k))parts.set(claim.k,[]);
    parts.get(claim.k).push(claim);
  }
  proposals.add(e.proposalId);
  ops.set(e.operationId,op);
}

function describe(op,now,byCase) {
  const {plan,reserve,attempt,cancel,cargo}=op;
  const {operationId,proposalId,turnId,stateVersion,rulesVersion,expiresAt,intent}=plan;
  const c=byCase.get(attempt?.attemptId);
  const m=c?.movement;
  const prior=[...op.predecessors].map(id=>byCase.get(id));
  const blockedBy=[...op.predecessors].filter(id=>!byCase.get(id)?.rejected);
  const replanAfter=prior.map(p=>p.assessment.rejectedAt).filter(Boolean).sort().at(-1)??null;
  let status=stage(op,now);
  if(c?.conflict)status='review';
  else if(c?.rejected)status='rejected';
  else if(m?.receipt)status='delivered';
  else if(m?.departure)status='sent';
  const open=['reserved','unknown','review','sent'].includes(status);
  // Señales para H2.2. Lo ya debitado no debe restarse de nuevo. La
  // liberación aislada de la flota nunca confirma el destino de la carga.
  return {operationId,proposalId,turnId:attempt?.turnId??turnId??null,stateVersion,rulesVersion,expiresAt,
    reservationId:reserve?.reservationId??null,attemptId:attempt?.attemptId??null,
    movementId:c?.movementId??null,status,nextCheck:blockedBy.length&&checks[status]?'resolve_conflict':
      m?.debit&&status==='unknown'?'verify_departure':checks[status]??null,reason:cancel?.reason??c?.conflict??
        (c?.rejected?c.assessment.reasons[0]:null),intent,cargo,
    blockDuplicate:!['expired','cancelled','rejected'].includes(status),
    blockedBy,replanAfter,assessment:c?.assessment??null,
    protectCargo:open&&!m?.debit,protectShips:open&&!c?.shipsFree,
    debitConfirmed:!!m?.debit,departureConfirmed:!!m?.departure,receiptConfirmed:!!m?.receipt,
    debitBy:m?.debit?.by??null,departureBy:m?.departure?.by??null,receiptBy:m?.receipt?.by??null,
    shipsFreeObserved:!!c?.shipsFree,caseStatus:c?.caseStatus??null,
    history:[plan,reserve,attempt,cancel].filter(Boolean).map(e=>e.eventId),
    evidence:c?.evidence??[]};
}

export function operationBook(account,saved) {
  const scope=scopeOf(account);
  const events=[],ids=new Map(),ops=new Map(),proposals=new Set(),parts=new Map();
  const reservations=new Set(),attempts=new Map(),facts=new Map();
  const resolve=at=>assessments(scope,[...facts.values()],at);

  function evidence(row,recordedAt) {
    const id=JSON.stringify([row.source,row.evidenceId]);
    const old=facts.get(id);
    if(old) {
      check(same(old,{...row,recordedAt:old.recordedAt}),'La prueba ya existe con otro contenido');
      return;
    }
    facts.set(id,{...row,recordedAt});
  }

  function apply(e) {
    const {operationId,recordedAt}=e;
    if(e.kind==='evidence') {
      fields(e,['kind','eventId','recordedAt','fact']);
      const owner=attempts.get(e.fact?.caseId);
      const fact=transportFact(scope,e.fact,recordedAt,owner);
      if(fact.caseId)check(owner&&owner.attempt.recordedAt<=fact.observedAt,
        'Prueba anterior al intento o ajena al registro');
      evidence(fact,recordedAt);
      return;
    }
    key(operationId);
    let result;
    const current=()=>result??=resolve(recordedAt);
    if(e.kind==='propose')return propose(e,ops,proposals,parts,current);
    const op=ops.get(operationId);
    check(op,'Operación inexistente');
    const before=stage(op,recordedAt);
    if(e.kind==='reserve'||e.kind==='attempt')for(const id of op.predecessors)
      check(current().get(id)?.rejected,'Revisar el intento anterior');
    if(e.kind==='reserve') {
      fields(e,[...common,'reservationId','proposalId']);
      check(before==='proposed'&&e.proposalId===op.plan.proposalId&&
        !reservations.has(key(e.reservationId)),'Reserva inválida');
      reservations.add(e.reservationId);
      op.reserve=e;
    } else if(e.kind==='cancel') {
      fields(e,[...common,'reason']);
      check(['proposed','reserved'].includes(before),'No se puede cancelar después del intento o vencimiento');
      key(e.reason);
      op.cancel=e;
    } else if(e.kind==='attempt') {
      fields(e,[...common,'reservationId','attemptId','turnId']);
      if(e.turnId!==undefined)key(e.turnId);
      check(before==='reserved'&&e.reservationId===op.reserve.reservationId&&
        !attempts.has(key(e.attemptId)),'Intento inválido o repetido');
      const {originId,destinationId}=op.plan.intent;
      evidence(normalize({kind:'attempt',source:'ikanager',evidenceId:e.eventId,
        observedAt:recordedAt,recordedAt,caseId:e.attemptId,originId,destinationId,cargo:op.cargo}),recordedAt);
      attempts.set(e.attemptId,op);
      op.attempt=e;
    } else throw new TypeError('Evento de operación desconocido');
  }

  function record(input) {
    const e=structuredClone(input);
    check(same(e,JSON.parse(JSON.stringify(e))),'Se requieren datos JSON reproducibles');
    const id=key(e.eventId);
    utc(e.recordedAt);
    if(ids.has(id)) {
      check(same(ids.get(id),e),'Clave de evento reutilizada con otros datos');
      return {eventId:id,inserted:false};
    }
    check(!events.length||events.at(-1).recordedAt<=e.recordedAt,'Registro fuera de orden');
    apply(e);
    events.push(e);
    ids.set(id,e);
    return {eventId:id,inserted:true};
  }

  function snapshot() {
    return structuredClone({model:OPERATIONS,...scope,events});
  }

  function review(knownAt) {
    utc(knownAt);
    if(events.at(-1)?.recordedAt>knownAt) {
      const prefix=events.filter(e=>e.recordedAt<=knownAt);
      return operationBook(scope,{model:OPERATIONS,...scope,events:prefix}).review(knownAt);
    }
    const cases=resolve(knownAt);
    const operations=[...ops.values()].map(op=>describe(op,knownAt,cases));
    return structuredClone({model:OPERATIONS,...scope,knownAt,operations,
      attempts:attempts.size,deliveries:operations.filter(o=>o.receiptConfirmed).length});
  }

  if(saved!==undefined) {
    fields(saved,['model','worldId','accountId','events']);
    check(saved.model===OPERATIONS&&same(scopeOf(saved),scope)&&Array.isArray(saved.events),
      'Versión, cuenta o historial incompatible');
    for(const event of saved.events)record(event);
  }
  return {record,snapshot,review};
}

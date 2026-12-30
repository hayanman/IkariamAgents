// H4.1 · Una sola proyección para el resumen y el detalle.
// No se serializan la vista del diario, los recibos ni los expedientes vecinos.
import {createHash} from 'node:crypto';
import {check} from './trade-balance.mjs';

const madrid=new Intl.DateTimeFormat('es-ES',{
  timeZone:'Europe/Madrid',dateStyle:'short',timeStyle:'medium',hourCycle:'h23'
});
export function localTime(instant) {
  return madrid.format(new Date(instant));
}

const labels={
  unknown:'Resultado desconocido',proposed:'Propuesta',reserved:'Reserva vigente',
  expired:'Plan vencido',sent:'En tránsito',delivered:'Entrega acreditada',
  review:'Pruebas en conflicto',cancelled:'Plan cancelado',rejected:'Rechazo acreditado',
  queued:'En espera de la ronda',deferred:'Solicitud aplazada'
};
const directions={
  identify_movement:'Identifica el movimiento antes de dar por hecha la salida.',
  verify_departure:'Comprueba la salida del movimiento identificado.',
  verify_receipt:'Comprueba la recepción del mismo movimiento.',
  resolve_conflict:'Contrasta las pruebas en conflicto.',
  refresh_and_replan:'Actualiza los datos antes de preparar otro plan.',
  replan:'Revisa las necesidades y prepara un nuevo plan si procede.',
  check_availability:'Comprueba la disponibilidad antes de reservar.',
  revalidate:'Vuelve a validar el plan antes de decidir.',
  await_round:'Espera el resultado de la ronda.',
  complete:'La recepción está acreditada.'
};

function guidance(op,fresh,archived) {
  if(archived)return {next:'open_current',instruction:'Consulta el diario vigente antes de decidir.'};
  let next=op.nextCheck??op.next;
  // Puede existir ya un vínculo único aunque aún no haya efecto físico.
  if(next==='identify_movement'&&(op.movementId||op.assessment?.linkedIds.length===1))
    next='verify_departure';
  if(op.status==='deferred'||op.status==='queued')next=op.next;
  if(op.status==='delivered'&&!fresh)next='refresh_fields';
  if(!op.attemptId&&!fresh&&['reserved','proposed'].includes(op.status))next='refresh_fields';
  if(op.status==='reserved'&&op.revalidate)next=op.revalidate;
  const instruction=directions[next]??(next.startsWith('refresh_')?
    'Renueva las lecturas necesarias antes de planificar.':'Revisa las condiciones del plan.');
  return {next,instruction:instruction+(op.attemptId&&op.blockDuplicate&&op.status!=='delivered'?
    ' No repitas el envío.':'')};
}

function history(entries,op) {
  const events=[];
  for(const {type,request:r,result,recordedAt,settlement} of entries) {
    if(type==='evidence'&&op.evidence.some(([s,id])=>s===r.fact.source&&id===r.fact.evidenceId)) {
      const {kind,source,observedAt}=r.fact;
      events.push({kind,source,observedAt,recordedAt});
    }
    if(['propose','reserve','attempt'].includes(type)&&r.operationId===op.operationId) {
      const kind=type==='reserve'?(result.status??(result.accepted?'reserved':'denied')):type;
      events.push({kind,source:'ikanager',recordedAt});
    }
    const decision=settlement?.find(d=>d.operationId===op.operationId);
    if(decision)events.push({kind:decision.status,source:'ikanager',recordedAt});
  }
  return events;
}

function measurements(view,op) {
  const {originId,destinationId}=op.intent;
  const maxAge=view.rules.maxAgeSeconds;
  const rows=[];
  function add(name,row,units,limit) {
    if(!row) {
      rows.push({name,source:null,units:null,observedAt:null,recordedAt:null,expiresAt:null,fresh:false});
      return;
    }
    const {observedAt,recordedAt,source}=row;
    const ageLimit=new Date(Date.parse(observedAt)+1000*maxAge).toISOString().replace('.000Z','Z');
    const expiresAt=limit&&limit<ageLimit?limit:ageLimit;
    rows.push({name,source,units,observedAt,recordedAt,expiresAt,fresh:view.knownAt<expiresAt});
  }
  for(const resource of Object.keys(op.cargo)) {
    const find=city=>view.observations.find(r=>r.cityId===city&&(r.resource??'wine')===resource);
    const from=find(originId),to=find(destinationId);
    add(resource+'.origin',from?.stock,from?.stock.units);
    add(resource+'.destination',to?.stock,to?.stock.units);
    add(resource+'.capacity',to?.capacity,to?.capacity.units);
  }
  const {source,recordedAt,fleet}=view.reading;
  const observedFree=fleet.free??((fleet.total??fleet.purchasedShips+fleet.bonusShips)-fleet.busyShips);
  add('fleet',{source,recordedAt,observedAt:view.fleet.observedAt},
    observedFree,view.fleet.refreshBy);
  return rows;
}

export function operationCard(view,entries,{reference,alias,scenario},previous,status) {
  const matches=view.operations.filter(o=>o.operationId===alias);
  check(matches.length===1,'Operación desconocida');
  const op=matches[0],{originId,destinationId}=op.intent;
  const hold=view.commitments.find(c=>c.operationId===alias);
  const fields=measurements(view,op);
  const freshness=Object.fromEntries(fields.map(r=>[r.name,r.fresh]));
  const fresh=fields.every(r=>r.fresh);
  const archived=status==='verified_archive';
  const at=view.knownAt;
  const id=createHash('sha256').update(JSON.stringify([reference,status,view.checksum,at]))
    .digest('base64url');
  const cut={id,sequence:view.sequence,version:view.version,rules:view.rulesVersion,
    at,madrid:localTime(at),changed:previous!==undefined&&previous!==id};
  const summary={reference,alias,scenario,cut,origin:originId,destination:destinationId,
    cargo:op.cargo,state:op.status,label:labels[op.status],attempted:!!op.attemptId,
    blockDuplicate:op.blockDuplicate,departure:op.departureConfirmed,deliveries:Number(op.receiptConfirmed),
    retained:op.protectCargo?hold?.cargo??{}:{},ships:hold?.ships??0,
    space:op.receiptConfirmed?{}:hold?.space??{},freshness,fresh,
    reason:op.reason??op.deferral?.reason??op.assessment?.finding??op.revalidate??op.status,
    ...guidance(op,fresh,archived)};
  // Un ajuste por débito/recepción sobre un saldo anterior no es una segunda reserva.
  const accounting={debited:op.debitBy||op.receiptBy?hold?.cargo??{}:{},
    received:op.receiptBy?hold?.space??{}:{}};
  const detail={cutId:id,planExpiresAt:op.expiresAt,fields,history:history(entries,op),
    mode:view.mode,maxAgeSeconds:view.rules.maxAgeSeconds,perShip:view.fleet.perShip,
    plannedShips:op.intent.ships,accounting,shipsFreeObserved:op.shipsFreeObserved,
    unknownFields:fields.filter(f=>!f.observedAt).map(f=>f.name),
    minimum:Object.fromEntries(Object.keys(op.cargo).map(r=>[r,view.balances.find(b=>
      b.cityId===originId&&b.resource===r)?.floor??0]))};
  return {status,canWrite:false,summary,detail};
}

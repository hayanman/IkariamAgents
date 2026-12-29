// H2.4 · Contrato de prueba sin conexión. La procedencia de una respuesta
// debe comprobarla el adaptador antes de convertirla en un hecho.
import {isDeepStrictEqual as same} from 'node:util';
import {scopeOf,normalize,reconcile} from './shipment-events.mjs';
import {key} from './observations.mjs';
import {fields} from './operation-intent.mjs';
import {check} from './trade-balance.mjs';
import {utc} from './wine.mjs';

const physical=['debit','departure','receipt'];
const legacy=['reference','link',...physical,'ships_free'];
const standard=['kind','source','evidenceId','observedAt','worldId','accountId','caseId'];
const ref=row=>[row.source,row.evidenceId];

export function transportFact(scope,fact,recordedAt,op) {
  check(fact&&!Object.hasOwn(fact,'recordedAt'),'Evidencia incompatible');
  if(legacy.includes(fact.kind))return normalize({...fact,recordedAt});
  check(same(scopeOf(fact),scope),'Prueba de otra cuenta');
  key(fact.evidenceId);
  check(op?.attempt&&op.attempt.attemptId===key(fact.caseId)&&
    op.attempt.recordedAt<=utc(fact.observedAt)&&fact.observedAt<=recordedAt,
    'Prueba sin intento compatible');
  if(fact.kind==='search') {
    fields(fact,[...standard,'result']);
    check(['fleet','movements','port','cities'].includes(fact.source)&&fact.result==='not_found',
      'Búsqueda sin resultado inválida');
  } else {
    fields(fact,[...standard,'attemptEventId','operationId','reason','effects',
      'originId','destinationId','ships','cargo']);
    check(fact.kind==='rejection'&&fact.source==='order_response'&&fact.effects==='none',
      'Falta un rechazo explícito sin efectos');
    key(fact.reason);
    const {plan,attempt,cargo}=op;
    check(fact.operationId===plan.operationId&&fact.attemptEventId===attempt.eventId&&
      fact.originId===plan.intent.originId&&fact.destinationId===plan.intent.destinationId&&
      fact.ships===plan.intent.ships&&same(fact.cargo,cargo),
      'El rechazo no identifica el intento y su carga exacta');
  }
  return {...fact,recordedAt};
}

function index(rows,field) {
  const groups=new Map();
  for(const row of rows) {
    if(!row[field])continue;
    if(!groups.has(row[field]))groups.set(row[field],[]);
    groups.get(row[field]).push(row);
  }
  return groups;
}

// El caso se resuelve desde todas las pruebas conocidas, sin dar prioridad
// al último mensaje. Los indicios jamás sustituyen un vínculo comprobado.
export function assessments(scope,rows,knownAt) {
  rows=rows.filter(r=>r.recordedAt<=knownAt);
  const report=reconcile(scope,rows.filter(r=>!['search','rejection'].includes(r.kind)),knownAt);
  const local=index(rows,'caseId'),movements=index(rows,'movementId');
  const resolved=new Map(report.movements.map(m=>[m.movementId,m]));
  const results=new Map();
  for(const c of report.cases) {
    const own=local.get(c.caseId);
    const rejections=own.filter(r=>r.kind==='rejection');
    const searches=own.filter(r=>r.kind==='search');
    const links=[...new Set(own.filter(r=>r.kind==='link').map(r=>r.movementId))];
    const linked=links.flatMap(id=>movements.get(id)??[]).filter(r=>r.kind!=='link');
    const movement=resolved.get(c.movementId);
    // Varios transportes de carga idéntica no contradicen por sí solos
    // una negativa expresa. Sí se revisan los vínculos incompatibles.
    const ambiguous=c.status==='ambiguous'&&(!rejections.length||links.length>0);
    const conflict=ambiguous?'ambiguous_movement':
      c.status==='conflict'?'incompatible_movement':
      rejections.length&&linked.some(r=>physical.includes(r.kind))?'rejection_and_effect':null;
    const rejected=!!rejections.length&&!conflict;
    const m=conflict||rejected?null:movement;
    const state=kind=>conflict?'disputed':rejected?'ruled_out':m?.[kind]?'confirmed':'unproven';
    const effects=Object.fromEntries(physical.map(kind=>[kind,{
      verdict:state(kind),by:m?.[kind]?.by??null,
      evidence:linked.filter(r=>r.kind===kind).map(ref)}]));
    const free=own.concat(linked).filter(r=>r.kind==='ships_free');
    const shipsFree=c.shipsFree&&!conflict;
    effects.ships_free={verdict:shipsFree?'confirmed':conflict?'disputed':'unproven',evidence:free.map(ref)};
    effects.rejection={verdict:rejected?'confirmed':rejections.length?'disputed':'unproven',
      evidence:rejections.map(ref)};
    const finding=conflict??(rejected?'explicit_rejection':m?.receipt?'receipt':m?.departure?'departure':
      m?.debit?'debit_only':shipsFree?'ships_only':searches.length?'no_match':
      links.length?'link_without_effect':c.candidates.length?'candidate_without_link':'no_proof');
    results.set(c.caseId,{movement:m,caseStatus:conflict==='rejection_and_effect'?'conflict':rejected?'rejected':c.status,
      movementId:m?.movementId??null,conflict,rejected,shipsFree,
      evidence:[...own,...linked].map(ref),
      assessment:{finding,effects,searches:searches.map(ref),linkedIds:links,candidates:c.candidates,
        rejectedAt:rejected?rejections[0].recordedAt:null,
        reasons:rejections.map(r=>r.reason)}});
  }
  return results;
}

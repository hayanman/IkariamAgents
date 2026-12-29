// H2.4 · Tres desenlaces alternativos del mismo envío ficticio.
import {restoreReservations} from '../src/reservations.mjs';
import {account,at,prepared,route} from './attempt-case.mjs';

const {snapshot,command}=prepared();
const {operationId,eventId,attemptId:caseId,reservationId,turnId}=command;
const cargo={wood:320},movementId='movement-one';
const event=(kind,m,source,data)=>({kind:'evidence',eventId:'proof-'+kind,recordedAt:at(m),
  fact:{kind,source,evidenceId:'ref-'+kind,observedAt:at(m),...data}});
const search=event('search',3,'movements',{...account,caseId,result:'not_found'});
const rejection=event('rejection',4,'order_response',{...account,caseId,attemptEventId:eventId,
  operationId,...route,ships:1,cargo,reason:'Rechazo de prueba antes del envío',effects:'none'});
const link=event('link',5,'review',{caseId,movementId,basis:'Cotejo sintético del manifiesto'});
const departure=event('departure',6,'movements',{movementId,...route,cargo});

for(const events of [[search],[search,rejection],[search,rejection,link,departure]]) {
  const b=restoreReservations(account,snapshot);
  b.record({kind:'attempt',eventId,attemptId:caseId,operationId,reservationId,turnId,recordedAt:at(2)});
  for(const entry of events)b.record(entry);
  const {operations:[op],balances:[origin,destination],fleet}=b.review(at(7));
  console.log(JSON.stringify({status:op.status,finding:op.assessment.finding,next:op.nextCheck,
    reserved:origin.reserved,inbound:destination.inbound,ships:fleet.reservedShips}));
}

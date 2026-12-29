// Caso ficticio compartido por el ejemplo y las pruebas de interrupción.
import {reservationBook} from '../src/reservations.mjs';

export const account={worldId:'demo',accountId:'user'};
export const at=minute=>'2026-03-01T08:'+String(minute).padStart(2,'0')+':00Z';
export const route={originId:'A',destinationId:'B'};
export function reading() {
  return {...account,version:7,rulesVersion:'rules-1',recordedAt:at(0),mode:'peace',maxAgeSeconds:900,
    fleet:{observedAt:at(0),purchasedShips:1,bonusShips:1,bonusUntil:at(9),busyShips:0,upgradeLevel:2},
    balances:['A','B'].map(cityId=>({cityId,resource:'wood',observedAt:at(0),capacity:1500,
      stock:cityId==='A'?1000:0}))};
}

export function transport(id='one',version=7,minute=0) {
  const keys={operationId:id,proposalId:'plan-'+id,slot:'P1'};
  const intent={...route,ships:1,lines:[{needId:'job-'+id,resource:'wood',offset:0,units:320,total:320}]};
  const proposal={...keys,kind:'propose',eventId:'proposal-'+id,turnId:'group',
    stateVersion:String(version),rulesVersion:'rules-1',recordedAt:at(minute),expiresAt:at(8),
    intent,ranks:[{kind:'construction',basePriority:70}]};
  const reservation={...keys,...route,eventId:'reserve-'+id,recordedAt:at(minute+1),reservationId:'r-'+id};
  const command={...account,...keys,intent,reservationId:reservation.reservationId,turnId:'group',
    expectedVersion:version+1,rulesVersion:'rules-1',eventId:'attempt-'+id,attemptId:'i-'+id};
  return {proposal,reservation,command};
}

export function prepared() {
  const b=reservationBook(account,reading());
  const {proposal,reservation,command}=transport();
  b.record(proposal);
  b.reserveBatch([reservation]);
  return {snapshot:b.snapshot(),command};
}

// H2.6 · Barrido determinista en memoria. El oráculo usa cantidades de
// carga y barcos, sin consultar los resultados del planificador.
import assert from 'node:assert/strict';
import {reservationBook,restoreReservations} from '../src/reservations.mjs';
import {decideAttempt} from '../src/attempts.mjs';
import {account,at,prepared,reading,route,transport} from './attempt-case.mjs';

export function capacityMatrix() {
  const stats={cases:0,refusedAtReservation:0,refusedAtAttempt:0,started:0};
  for(const [upgradeLevel,capacity] of [[0,500],[7,640],[8,660]])
  for(const purchasedShips of [1,2,4])
  for(const bonusShips of [1,2])
  for(const busyShips of [0,1,2])
  for(const multiple of [1,2,3])
  for(const delta of [-1,0,1])
  for(const refresh of ['full','header','no_deadline'])
  for(const offset of [-1,0,1]) {
    const total=purchasedShips+bonusShips,free=total-busyShips;
    const units=multiple*capacity+delta,ships=multiple+(delta>0?1:0);
    const s=reading(),when=new Date(Date.parse(at(4))+offset*1000).toISOString().replace('.000Z','Z');
    s.fleet={observedAt:at(0),upgradeLevel,purchasedShips,bonusShips,busyShips,bonusUntil:at(4)};
    s.balances=s.balances.map((b,i)=>({...b,stock:i?0:4000,capacity:5000}));
    const b=reservationBook(account,s);
    const {proposal,reservation,command}=transport();
    command.intent.ships=ships;
    const line=command.intent.lines[0];
    line.units=line.total=units;
    b.record(proposal);
    const [hold]=b.reserveBatch([reservation]);
    stats.cases++;
    const details=()=>JSON.stringify({upgradeLevel,purchasedShips,bonusShips,busyShips,units,refresh,offset});
    if(units>free*capacity) {
      assert.equal(hold.reason,'fleet_short',details());
      stats.refusedAtReservation++;
      continue;
    }
    assert.ok(hold.accepted,details());
    const fleet=refresh==='header'?{observedAt:at(0),total,free,perShip:capacity}:{...s.fleet};
    if(refresh==='no_deadline')delete fleet.bonusUntil;
    b.refresh({...s,version:9,recordedAt:at(2),fleet});
    const result=decideAttempt(b,new Map(),{...command,expectedVersion:9},when);
    const available=Math.max(0,purchasedShips+(offset<0?bonusShips:0)-busyShips);
    if(units<=available*capacity) {
      assert.equal(result.outcome,'started',details());
      assert.equal(result.receipt.perShip,capacity);
      stats.started++;
    } else {
      assert.equal(result.reason,'fleet_short',details());
      assert.equal(b.review(when).attempts,0);
      stats.refusedAtAttempt++;
    }
  }
  return stats;
}

function* permutations(items) {
  if(!items.length)yield [];
  for(const x of items)
    for(const tail of permutations(items.filter(y=>x!==y)))yield [x,...tail];
}

export function evidenceMatrix() {
  const {snapshot,command}=prepared();
  const {operationId,attemptId,eventId,turnId,reservationId}=command;
  const manifest={...route,movementId:'move',cargo:{wood:320}};
  const proof=(kind,source,m,extra=manifest)=>({kind:'evidence',eventId:kind+source,recordedAt:at(7),
    fact:{kind,source,observedAt:at(m),evidenceId:kind+source,...extra}});
  const facts=[
    proof('link','review',3,{caseId:attemptId,movementId:'move',basis:'Cotejo local'}),
    proof('departure','movements',3),proof('receipt','cities',4),proof('receipt','port',5),
    proof('debit','port',6),{kind:'refresh'}
  ];
  let cases=0;
  for(const steps of permutations(facts)) {
    const b=restoreReservations(account,snapshot);
    b.record({kind:'attempt',operationId,attemptId,eventId,turnId,reservationId,recordedAt:at(2)});
    for(const e of steps) {
      if(e.kind==='refresh') {
        const s=reading();
        b.refresh({...s,recordedAt:at(7),version:b.review(at(7)).version+1,
          balances:s.balances.map((r,i)=>({...r,stock:i?320:680,observedAt:at(5)}))});
      } else {
        assert.equal(b.record(e).inserted,true);
        assert.equal(b.record(e).inserted,false);
      }
    }
    const v=b.review(at(8)),[source,target]=v.balances;
    assert.deepEqual([v.attempts,v.deliveries,v.fleet.reservedShips,source.available,source.debited,
      target.inbound,target.space,v.commitments.length],[1,1,0,680,0,0,1180,0]);
    assert.deepEqual(restoreReservations(account,b.snapshot()).review(at(8)),v);
    cases++;
  }
  return {cases};
}

if(import.meta.main)console.log(JSON.stringify({fleet:capacityMatrix(),evidence:evidenceMatrix()},null,2));

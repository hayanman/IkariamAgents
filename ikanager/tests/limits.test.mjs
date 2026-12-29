import test from 'node:test';
import assert from 'node:assert/strict';
import {capacityMatrix,evidenceMatrix} from '../examples/limit-matrix.mjs';
import {runLimits} from '../examples/limits.mjs';
import {account,at,reading,route,transport,prepared} from '../examples/attempt-case.mjs';
import {reservationBook,restoreReservations} from '../src/reservations.mjs';
import {decideAttempt} from '../src/attempts.mjs';

for(const offset of [-1,0,1]) {
  test('Dos procesos con copia antigua, bonus y entrega tardía · desfase '+offset+' s',async()=>{
    const r=await runLimits({offset,rounds:3});
    assert.equal(r.staleStarts,2);
    if(offset<0) {
      assert.deepEqual(r.orders,{started:1,stale_session:1,replay:4});
      assert.deepEqual(r.receipts,{inserted:1,stale_session:1,duplicate:4});
      assert.deepEqual([r.calls,r.attempts,r.deliveries,r.whileWaiting,r.shipsAvailable],[1,1,1,'fleet_short',1]);
    } else {
      assert.deepEqual(r.orders,{fleet_short:6});
      assert.deepEqual([r.calls,r.attempts,r.deliveries],[0,0,0]);
    }
  });
}

test('El umbral de carga y el vencimiento se contrastan con un cálculo independiente',()=>{
  assert.deepEqual(capacityMatrix(),{cases:4374,refusedAtReservation:1350,refusedAtAttempt:900,started:2124});
});

test('720 órdenes de recepción de seis actualizaciones dan el mismo saldo después de reiniciar',()=>{
  assert.deepEqual(evidenceMatrix(),{cases:720});
});

function reserved() {
  const s=reading();
  s.fleet.bonusUntil=at(4);
  const b=reservationBook(account,s);
  const {proposal,reservation,command}=transport();
  command.intent.ships=2;
  const line=command.intent.lines[0];
  line.total=line.units=850;
  b.record(proposal);
  assert.ok(b.reserveBatch([reservation])[0].accepted);
  const refresh=(minute,fleet)=>b.refresh({...s,version:b.review(at(minute)).version+1,recordedAt:at(minute),fleet});
  return {b,command,s,refresh};
}
const header=(minute,total=2)=>({observedAt:at(minute),total,free:total,perShip:540});

test('Reimportar una cabecera parcial no renueva el bonus ni altera el documento original',()=>{
  const {b,refresh,command}=reserved();
  for(const time of [0,2,3])refresh(4,header(time));
  const saved=b.snapshot();
  assert.deepEqual(saved.history.at(-1).reading.fleet,header(3));
  const rebuilt=restoreReservations(account,saved);
  assert.deepEqual(rebuilt.review(at(4)),b.review(at(4)));
  const v=rebuilt.review(at(4));
  assert.equal(v.fleet.total,1);
  assert.equal(v.fleet.deficit,1);
  const decision=decideAttempt(rebuilt,new Map(),{...command,expectedVersion:v.version},at(4));
  assert.equal(decision.reason,'fleet_short');
  assert.equal(rebuilt.review(at(4)).attempts,0);
});

test('Un vencimiento nuevo o una compra necesitan otra observación, no basta registrar más tarde',()=>{
  const {b,refresh,s}=reserved(),before=b.snapshot();
  for(const bad of [{...s.fleet,bonusUntil:at(6)},{...s.fleet,purchasedShips:2},header(0,3)])
    assert.throws(()=>refresh(3,bad),/lectura posterior/);
  assert.deepEqual(b.snapshot(),before);
  refresh(3,{...s.fleet,observedAt:at(3),bonusUntil:at(6)});
  assert.equal(b.review(at(4)).fleet.total,2);
  assert.equal(b.review(at(6)).fleet.total,1);
});

test('Una compra observada mantiene el vencimiento anterior si el bonus sigue igual',()=>{
  const {b,refresh,command}=reserved();
  refresh(3,{observedAt:at(3),purchasedShips:2,bonusShips:1,busyShips:0,perShip:540});
  assert.equal(b.review(at(3)).fleet.total,3);
  assert.equal(b.review(at(4)).fleet.total,2);
  assert.equal(decideAttempt(b,new Map(),{...command,expectedVersion:9},at(4)).outcome,'started');
});

test('Si el total cambia sin desglose se pide una lectura al vencer el bonus pendiente',()=>{
  const {b,refresh,command}=reserved();
  refresh(2,header(2,3));
  refresh(3,header(3,3));
  assert.equal(b.review(at(3)).fleet.fresh,true);
  const old=restoreReservations(account,b.snapshot());
  assert.equal(old.review(at(4)).fleet.fresh,false);
  assert.equal(decideAttempt(old,new Map(),{...command,expectedVersion:10},at(4)).reason,'refresh_fleet');
  refresh(4,header(4,2));
  assert.equal(b.review(at(4)).fleet.fresh,true);
  assert.equal(decideAttempt(b,new Map(),{...command,expectedVersion:11},at(4)).outcome,'started');
});

test('La pérdida de un bonus seguida de una mejora exige redimensionar el viaje pendiente',()=>{
  const {b,refresh,command}=reserved();
  refresh(4,{...header(4,2),perShip:560});
  assert.equal(decideAttempt(b,new Map(),{...command,expectedVersion:9},at(4)).reason,'replan_load');
  assert.equal(b.review(at(4)).attempts,0);
});

test('El débito comunicado después de una recepción no reduce otra vez el saldo ya actualizado',()=>{
  const {snapshot,command}=prepared(),{operationId,eventId,attemptId,reservationId,turnId}=command;
  const b=restoreReservations(account,snapshot);
  b.record({kind:'attempt',eventId,attemptId,operationId,reservationId,turnId,recordedAt:at(2)});
  const movementId='move',manifest={movementId,...route,cargo:{wood:320}};
  const add=(kind,source,m,details=manifest)=>b.record({kind:'evidence',eventId:kind,recordedAt:at(m),
    fact:{kind,source,evidenceId:kind,observedAt:at(m),...details}});
  add('link','review',3,{caseId:attemptId,movementId,basis:'Cotejo local'});
  add('receipt','cities',4);
  const s=reading();
  b.refresh({...s,version:12,recordedAt:at(5),balances:s.balances.map((x,i)=>({
    ...x,observedAt:at(5),stock:i?320:680}))});
  assert.equal(b.review(at(5)).balances[0].available,680);
  add('debit','port',6);
  const v=b.review(at(6));
  assert.deepEqual([v.balances[0].available,v.balances[0].debited,v.deliveries],[680,0,1]);
  assert.deepEqual([v.operations[0].receiptBy,v.operations[0].debitBy],[at(4),at(6)]);
  assert.deepEqual(restoreReservations(account,b.snapshot()).review(at(6)),v);
  add('departure','movements',7,{...manifest,at:at(7)});
  assert.equal(b.review(at(7)).operations[0].status,'review');
  assert.equal(b.review(at(7)).deliveries,0);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {restoreReservations} from '../src/reservations.mjs';
import {operationBook} from '../src/operations.mjs';
import {createAttemptJournal,openAttemptJournal} from '../src/attempt-journal.mjs';
import {account,at,prepared,route,reading,transport} from '../examples/attempt-case.mjs';

const {snapshot,command}=prepared();
const {operationId,eventId,turnId,attemptId:caseId,reservationId}=command;
const cargo={wood:320},movementId='move-1';
function evidence(kind,m,source,details) {
  return {kind:'evidence',eventId:'proof-'+kind,recordedAt:at(m),
    fact:{kind,source,evidenceId:'ref-'+kind,observedAt:at(m),...details}};
}
const search=evidence('search',3,'movements',{...account,caseId,result:'not_found'});
const rejection=evidence('rejection',4,'order_response',{...account,caseId,attemptEventId:eventId,
  operationId,...route,ships:1,cargo,reason:'Orden denegada en la simulación',effects:'none'});
const link=evidence('link',5,'review',{caseId,movementId,basis:'Contraste de prueba'});
const free=evidence('ships_free',4,'fleet',{caseId});
const debit=evidence('debit',5,'port',{movementId,...route,cargo});
const departure=evidence('departure',6,'movements',{movementId,...route,cargo});
const receipt=evidence('receipt',7,'cities',{movementId,...route,cargo});
const patch=(e,fields)=>({...e,fact:{...e.fact,...fields}});
const later=(e,m)=>({...e,recordedAt:at(m)});

function book(...events) {
  const b=restoreReservations(account,snapshot);
  b.record({kind:'attempt',operationId,eventId,turnId,attemptId:caseId,reservationId,recordedAt:at(2)});
  for(const e of events)b.record(e);
  return b;
}
function held(v) {
  const [a,b]=v.balances;
  return [a.reserved,a.debited,b.inbound,v.fleet.reservedShips,v.deliveries];
}
function replacement(b,m=5,id='other') {
  const r=transport(id,b.review(at(m)).version,m);
  r.command.intent=r.proposal.intent=command.intent;
  b.record(r.proposal);
  return r;
}
function renew(b,fleet=5,a=5,d=5) {
  const s=reading();
  s.fleet.observedAt=at(fleet);
  s.balances[0].observedAt=at(a);
  s.balances[1].observedAt=at(d);
  s.recordedAt=at(5);
  s.version=b.review(at(5)).version+1;
  b.refresh(s);
}

test('El silencio repetido y la caducidad mantienen la duda y el bloqueo',()=>{
  const b=book(search);
  for(const source of ['fleet','port','cities'])
    b.record({...patch(search,{source}),eventId:'lookup-'+source});
  const v=b.review(at(35)),[op]=v.operations;
  assert.equal(op.assessment.searches.length,4);
  assert.equal(op.assessment.finding,'no_match');
  assert.equal(op.status,'unknown');
  assert.ok(op.blockDuplicate);
  assert.deepEqual(held(v),[320,0,320,1,0]);
  assert.throws(()=>replacement(b),/Tramo/);
});

test('El rechazo completo libera tres compromisos sin sumar existencias ni acreditar entrega',()=>{
  const b=book(search,rejection);
  const v=b.review(at(7)),[op]=v.operations;
  assert.deepEqual(held(v),[0,0,0,0,0]);
  assert.deepEqual(v.commitments,[]);
  assert.equal(v.balances[0].available,1000);
  assert.equal(v.balances[1].stock,0);
  assert.equal(op.status,'rejected');
  assert.equal(op.nextCheck,'refresh_and_replan');
  assert.equal(op.assessment.rejectedAt,at(4));
  assert.equal(op.assessment.effects.rejection.verdict,'confirmed');
  assert.equal(op.assessment.effects.receipt.verdict,'ruled_out');
  assert.ok(!op.shipsFreeObserved&&!op.blockDuplicate);
  assert.equal(v.attempts,1);
  assert.deepEqual(restoreReservations(account,b.snapshot()).review(at(7)),v);
});

test('La negativa debe identificar íntegramente el intento y proceder de la fuente correcta',()=>{
  const b=book(),before=b.snapshot();
  for(const field of Object.keys(rejection.fact)) {
    const bad=structuredClone(rejection);
    delete bad.fact[field];
    assert.throws(()=>b.record(bad),field);
  }
  for(const bad of [{worldId:'elsewhere'},{accountId:'other'},{operationId:'two'},{caseId:'i-two'},
    {attemptEventId:'attempt-two'},{originId:'C'},{destinationId:'C'},{ships:2},{reason:' '},
    {cargo:{wood:321}},{cargo:{wood:320,wine:1}},{cargo:{marble:320}},{effects:'unknown'},
    {observedAt:at(1)},{observedAt:at(5)},{source:'fleet'},{source:'player'},{raw:'html'}])
    assert.throws(()=>b.record(patch(rejection,bad)),JSON.stringify(bad));
  for(const bad of [{source:'order_response'},{worldId:'other'},{result:'rejected'},
    {caseId:'i-two'},{effects:'none'},{observedAt:at(0)}])
    assert.throws(()=>b.record(patch(search,bad)));
  assert.deepEqual(b.snapshot(),before);
  assert.throws(()=>restoreReservations(account,snapshot).record(rejection),/intento/);
});

test('La misma referencia no permite cambiar lo observado ni la primera fecha de registro',()=>{
  const b=book(rejection);
  assert.equal(b.record(rejection).inserted,false);
  const copy={...later(rejection,5),eventId:'repeated'};
  b.record(copy);
  assert.throws(()=>b.record({...patch(copy,{reason:'Otro motivo'}),eventId:'changed'}),/otro contenido/);
  const a=b.review(at(6)).operations[0].assessment;
  assert.equal(a.rejectedAt,at(4));
  assert.deepEqual(a.effects.rejection.evidence,[['order_response','ref-rejection']]);
});

test('El estado físico y las pruebas directas de cada hecho se consultan por separado',()=>{
  for(const [facts,name,expected] of [
    [[free],'ships_free',[320,0,320,0,0]],
    [[link,debit],'debit',[0,320,320,1,0]],
    [[link,departure],'departure',[320,0,320,1,0]],
    [[link,receipt],'receipt',[0,320,320,0,1]]
  ]) {
    const v=book(search,...facts).review(at(7)),a=v.operations[0].assessment;
    assert.deepEqual(held(v),expected);
    for(const [key,value] of Object.entries(a.effects))
      assert.equal(value.verdict,name===key?'confirmed':'unproven',key);
    assert.deepEqual(a.effects[name].evidence,[[facts.at(-1).fact.source,'ref-'+name]]);
  }
});

test('La coincidencia de ruta y carga no acredita que el intento sea el responsable',()=>{
  const b=book(departure),v=b.review(at(7));
  assert.equal(v.operations[0].assessment.finding,'candidate_without_link');
  assert.deepEqual(v.operations[0].assessment.candidates,[movementId]);
  assert.deepEqual(held(v),[320,0,320,1,0]);
  b.record(later(rejection,7));
  assert.equal(b.review(at(7)).operations[0].status,'rejected');
  b.record(later(link,8));
  assert.equal(b.review(at(8)).operations[0].status,'review');
});

test('Una prueba vinculada de cualquiera de los tres efectos impide cerrar por rechazo',()=>{
  for(const effect of [debit,departure,receipt]) {
    const b=book(rejection,link,effect),v=b.review(at(8)),[op]=v.operations;
    assert.equal(op.status,'review');
    assert.equal(op.nextCheck,'resolve_conflict');
    assert.equal(op.assessment.finding,'rejection_and_effect');
    assert.equal(op.assessment.effects.rejection.verdict,'disputed');
    assert.equal(op.assessment.effects[effect.fact.kind].verdict,'disputed');
    assert.deepEqual(held(v),[320,0,320,1,0]);
    assert.throws(()=>replacement(b,7),/Tramo/);
  }
});

function* permutations(entries) {
  if(!entries.length)yield [];
  for(const item of entries)
    for(const rest of permutations(entries.filter(x=>x!==item)))yield [item,...rest];
}
test('Las 120 secuencias de recepción de cinco pruebas incompatibles dan la misma decisión',()=>{
  let count=0;
  for(const entries of permutations([rejection,link,debit,departure,receipt])) {
    const v=book(...entries.map(e=>later(e,7))).review(at(7)),[op]=v.operations;
    assert.equal(op.assessment.finding,'rejection_and_effect');
    assert.equal(op.evidence.length,6);
    assert.deepEqual(held(v),[320,0,320,1,0]);
    count++;
  }
  assert.equal(count,120);
});

test('La sustitución exige flota, existencias y espacio posteriores al registro del rechazo',()=>{
  for(const [f,a,d,reason] of [[4,5,5,'refresh_fleet'],[5,4,5,'refresh_stock'],
    [5,5,4,'refresh_space'],[5,5,5,null]]) {
    const b=book(rejection);
    renew(b,f,a,d);
    const r=replacement(b);
    const [result]=b.reserveBatch([r.reservation]);
    assert.equal(result.reason,reason);
    assert.equal(result.accepted,!reason);
    assert.equal(b.review(at(6)).operations[1].replanAfter,at(4));
  }
});

async function journal(t) {
  const dir=mkdtempSync(join(tmpdir(),'effects-')),file=join(dir,'journal.sqlite');
  const open=()=>openAttemptJournal(file,account);
  createAttemptJournal(file,account,snapshot);
  let j=open(),calls=0;
  const simulate=()=>calls++;
  t.after(()=>{j.close();rmSync(dir,{recursive:true,force:true});});
  await j.tryOnce(command,at(2),simulate);
  j.record(search);
  j.record(rejection);
  j.close();
  j=open();
  return {j,simulate,count:()=>calls,reopen:()=>{j.close();j=open();return j;}};
}

test('El diario conserva el primer justificante y solo admite una operación nueva',async t=>{
  const {j,simulate,count,reopen}=await journal(t);
  const replay=await j.tryOnce(command,at(5),simulate);
  assert.deepEqual([replay.outcome,replay.status,replay.next],['replay','rejected','refresh_and_replan']);
  const other=await j.tryOnce({...command,attemptId:'again',eventId:'other'},at(5),simulate);
  assert.equal(other.reason,'already_attempted');
  assert.equal(count(),1);
  renew(j);
  const r=replacement(j);
  assert.ok(j.reserveBatch([r.reservation])[0].accepted);
  const next=await j.tryOnce(r.command,at(7),simulate);
  assert.equal(next.outcome,'started');
  assert.equal(count(),2);
  const v=reopen().review(at(7));
  assert.equal(v.attempts,2);
  assert.deepEqual(v.operations.map(o=>o.status),['rejected','unknown']);
  assert.deepEqual(held(v),[320,0,320,1,0]);
});

test('Un efecto tardío bloquea la sustitución incluso con reserva y versión actualizada',async t=>{
  const {j,simulate,count,reopen}=await journal(t);
  renew(j);
  const r=replacement(j);
  assert.ok(j.reserveBatch([r.reservation])[0].accepted);
  j.record(later(link,6));
  j.record(later(departure,7));
  const recovered=reopen(),v=recovered.review(at(7)),[prior,next]=v.operations;
  assert.equal(prior.status,'review');
  assert.deepEqual(next.blockedBy,[caseId]);
  assert.equal(next.revalidate,'prior_attempt_disputed');
  assert.equal(next.next,'resolve_conflict');
  const decision=await recovered.tryOnce({...r.command,expectedVersion:v.version},at(7),simulate);
  assert.equal(decision.reason,'prior_attempt_disputed');
  assert.equal(count(),1);
  assert.equal(recovered.review(at(8)).operations[1].status,'expired');
  assert.deepEqual(held(recovered.review(at(8))),[320,0,320,1,0]);
});

test('Una negativa tardía cambia el dictamen desde su registro, sin reescribir lo ya conocido',()=>{
  const b=operationBook(account);
  const {proposal,reservation}=transport();
  const {ranks,slot,...plan}=proposal;
  const {originId,destinationId,slot:reservedSlot,...hold}=reservation;
  b.record(plan);
  b.record({...hold,kind:'reserve'});
  b.record({kind:'attempt',operationId,eventId,turnId,attemptId:caseId,reservationId,recordedAt:at(2)});
  for(const entry of [search,later(rejection,6),later(link,7),later(receipt,9)])b.record(entry);
  const by=m=>b.review(at(m)).operations[0];
  assert.equal(by(5).assessment.finding,'no_match');
  assert.equal(by(6).assessment.rejectedAt,at(6));
  assert.equal(by(7).status,'rejected');
  assert.equal(by(9).status,'review');
  assert.equal(by(9).movementId,null);
  assert.deepEqual(by(9).assessment.linkedIds,[movementId]);
  assert.equal(b.review(at(9)).deliveries,0);
});

test('Otros movimientos de igual carga no reabren un rechazo identificado',()=>{
  const second={...patch(receipt,{movementId:'move-2',evidenceId:'ref-2'}),eventId:'other-receipt'};
  const b=book(rejection,receipt,second),v=b.review(at(7));
  assert.deepEqual(v.operations[0].assessment.candidates,[movementId,'move-2']);
  assert.equal(v.operations[0].status,'rejected');
  assert.deepEqual(held(v),[0,0,0,0,0]);
  b.record(later(link,8));
  assert.equal(b.review(at(8)).operations[0].status,'review');
});

test('La negativa de una operación no puede liberar una segunda ni reutilizar su justificante',()=>{
  const b=book(rejection);
  renew(b);
  const r=replacement(b);
  b.reserveBatch([r.reservation]);
  const {operationId,eventId,attemptId,reservationId}=r.command;
  b.record({kind:'attempt',operationId,eventId,attemptId,reservationId,turnId,recordedAt:at(7)});
  const reused=patch(later(rejection,8),{operationId,caseId:attemptId,attemptEventId:eventId,observedAt:at(8)});
  assert.throws(()=>b.record({...reused,eventId:'reuse-ref'}),/otro contenido/);
  const v=b.review(at(8));
  assert.deepEqual(v.operations.map(op=>op.status),['rejected','unknown']);
  assert.deepEqual(held(v),[320,0,320,1,0]);
});

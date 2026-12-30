import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {exercise} from '../examples/offline.mjs';
import {scenario} from '../examples/offline-case.mjs';
import {sampleEvidence} from '../examples/offline-evidence.mjs';
import {evidenceTrial} from '../src/offline-evidence.mjs';
import {createOffline,openOffline,inspectCopy,restoreForReview,readArchive} from '../src/offline-session.mjs';

const {scope,at}=scenario();
const {copy,anchor,cut}=exercise();
const parent={scope,copy,anchor,baseAt:at(90)};
const {link,departure,receipt,free}=sampleEvidence(cut.operations[0],at);
const trial=(events,saved,id='cargo')=>evidenceTrial(parent,id,at(200),events,saved);
const resend=(e,t)=>({...e,eventId:'again-'+t,recordedAt:at(t)});
const alter=(e,changes)=>({...e,fact:{...e.fact,...changes}});
function dir(t,close=()=>{}) {
  const path=mkdtempSync(join(tmpdir(),'late-evidence-'));
  t.after(()=>{close();rmSync(path,{recursive:true,force:true,maxRetries:3});});
  return path;
}
function numbers(v) {
  const [a,b]=v.balances;
  return [a.reserved,a.debited,a.available,b.inbound,b.space,v.fleet.reservedShips,v.fleet.availableShips];
}

test('mismo origen, dos archivos restaurados, reinicio entre cada prueba y su copia',t=>{
  const paths=['a','b'].map(id=>join(dir(t),id+'.sqlite'));
  for(const p of paths) {
    const restored=restoreForReview(p,scope,copy,at(90),anchor);
    assert.deepEqual(restored.view,cut);
    assert.equal(restored.canWrite,false);
  }
  const sent=trial([link,departure]);
  const repeated=trial([resend(departure,110)],sent.checkpoint);
  assert.deepEqual(repeated.checkpoint,sent.checkpoint);
  assert.deepEqual(repeated.view,sent.view);
  assert.equal(sent.view.operations[0].status,'sent');
  assert.equal(sent.view.deliveries,0);
  assert.deepEqual(numbers(sent.view),[330,0,570,330,610,1,0]);
  const done=trial([receipt],repeated.checkpoint);
  const reopened=trial([resend(receipt,155)],done.checkpoint);
  assert.deepEqual(reopened.view,done.view);
  assert.deepEqual(reopened.checkpoint,done.checkpoint);
  assert.deepEqual([reopened.inserted,reopened.duplicates],[0,1]);
  const v=done.view,op=v.operations[0];
  assert.deepEqual([v.attempts,v.sequence,v.deliveries,op.status,op.next],[1,7,1,'delivered','complete']);
  assert.ok(op.departureConfirmed&&op.receiptConfirmed&&op.blockDuplicate&&!op.protectCargo);
  assert.deepEqual(v.imports.map(e=>[e.units,e.cityId,e.operationId,e.at,e.recordedAt]),
    [[330,'B',op.operationId,at(123),at(150)]]);
  assert.deepEqual(numbers(v),[0,330,570,330,610,0,1]);
  assert.deepEqual(v.observations,cut.observations);
  assert.deepEqual(op.attemptReceipt,cut.operations[0].attemptReceipt);
  assert.deepEqual(trial([],done.checkpoint).view,v);
  for(const p of paths)assert.deepEqual(readArchive(p,scope,at(90),anchor).view,cut);
});

test('la prueba independiente de la flota solo libera el mercante',()=>{
  const branch=trial([free,free],undefined,'fleet');
  const {view:v}=trial([],branch.checkpoint,'fleet');
  const op=v.operations[0];
  assert.deepEqual([v.sequence,v.attempts,v.deliveries,op.status,op.next],[5,1,0,'unknown','identify_movement']);
  assert.equal(op.assessment.finding,'ships_only');
  assert.ok(op.blockDuplicate&&op.protectCargo&&!op.protectShips&&op.shipsFreeObserved);
  assert.ok(!op.departureConfirmed&&!op.receiptConfirmed&&!op.debitConfirmed);
  assert.deepEqual(v.imports,[]);
  assert.deepEqual(numbers(v),[330,0,570,330,610,0,1]);
  assert.deepEqual(v.commitments,[{operationId:op.operationId,ships:0,cargo:{wine:330},space:{wine:330}}]);
  assert.deepEqual(numbers(trial([]).view),[330,0,570,330,610,1,0]);
});

test('una recepción del trayecto sin vínculo no se atribuye al intento',()=>{
  const orphan=trial([receipt]);
  assert.equal(orphan.view.operations[0].status,'unknown');
  assert.deepEqual(orphan.view.imports,[]);
  const linked=trial([resend(link,160)],orphan.checkpoint).view;
  assert.equal(linked.deliveries,1);
  assert.equal(linked.operations[0].departureConfirmed,false);
  assert.deepEqual(linked.imports.map(e=>e.units),[330]);
});

test('dos fuentes independientes del mismo movimiento producen una sola importación',()=>{
  const second=alter(resend(receipt,160),{source:'port',observedAt:at(140)});
  const done=trial([link,departure,receipt,second]);
  assert.equal(done.inserted,4);
  assert.equal(done.view.operations[0].assessment.effects.receipt.evidence.length,2);
  assert.deepEqual(done.view.imports.map(e=>e.units),[330]);
  assert.deepEqual(numbers(done.view),[0,330,570,330,610,0,1]);
});

test('las 30 ordenaciones del vínculo, dos salidas y dos recepciones convergen',()=>{
  const orders=new Set();
  function visit(prefix,rest) {
    if(!rest.length)orders.add(prefix);
    for(let i=0;i<rest.length;i++)visit(prefix+rest[i],rest.slice(0,i)+rest.slice(i+1));
  }
  visit('','LDDRR');
  assert.equal(orders.size,30);
  for(const order of orders) {
    const batch=[...order].map((k,i)=>resend(({L:link,D:departure,R:receipt})[k],160+i));
    const {view:v,inserted,duplicates}=trial(batch);
    assert.deepEqual([inserted,duplicates,v.sequence,v.attempts,v.deliveries],[3,2,7,1,1],order);
    assert.ok(v.operations[0].departureConfirmed);
    assert.deepEqual(v.imports.map(e=>e.units),[330]);
    assert.deepEqual(numbers(v),[0,330,570,330,610,0,1]);
  }
});

test('misma clave con otra carga invalida el lote y conserva el punto anterior',()=>{
  const first=trial([link]);
  const changed=alter(resend(receipt,160),{cargo:{wine:329}});
  assert.throws(()=>trial([departure,receipt,changed],first.checkpoint),/otro contenido/);
  assert.deepEqual(trial([],first.checkpoint).view,first.view);
  assert.equal(trial([departure,receipt],first.checkpoint).view.deliveries,1);
});

test('contradicciones en ruta, carga u hora física dejan el caso en revisión',()=>{
  for(const diff of [{originId:'C'},{cargo:{wine:329}},{at:at(6)}]) {
    const {view:v}=trial([link,departure,alter(receipt,diff)]);
    assert.equal(v.operations[0].status,'review');
    assert.equal(v.deliveries,0);
    assert.deepEqual(v.imports,[]);
    assert.deepEqual(numbers(v),[330,0,570,330,610,1,0]);
  }
});

test('referencia externa, cuenta, reloj de registro y formato del ensayo son obligatorios',()=>{
  for(const changed of [{anchor:undefined},{anchor:{...anchor,seq:3}},
    {scope:{...scope,accountId:'other'}},{scope:{...scope,scenarioId:'other'}},
    {copy:JSON.stringify({...JSON.parse(copy),checksum:'other'})}])
    assert.throws(()=>evidenceTrial({...parent,...changed},'cargo',at(200)));
  assert.throws(()=>evidenceTrial(parent,'cargo',at(89)));
  assert.throws(()=>evidenceTrial(parent,'cargo',at(140),[receipt]));
  assert.throws(()=>trial([resend(departure,80)]));
  assert.throws(()=>trial([receipt,departure]));
  assert.throws(()=>trial([alter(free,{caseId:'other'})]));
  assert.throws(()=>trial([alter(free,{source:'cities'})]));
  assert.throws(()=>trial([alter(receipt,{observedAt:at(180)})]));
});

test('un ensayo no puede intercambiarse, abrirse como copia ni iniciar órdenes',()=>{
  const {view,checkpoint}=trial([link,departure]);
  assert.ok(view.simulated&&!view.canWrite&&!('tryOnce' in view)&&!('checksum' in view));
  assert.throws(()=>trial([],checkpoint,'fleet'));
  assert.throws(()=>trial([],{...checkpoint,data:checkpoint.data+' '}));
  assert.throws(()=>evidenceTrial({...parent,baseAt:at(91)},'cargo',at(200),[],checkpoint));
  assert.throws(()=>inspectCopy(scope,checkpoint.data,at(200)));
  for(const kind of ['attempt','reserve','capture','propose','cancel'])
    assert.throws(()=>trial([{...receipt,kind}],checkpoint),/solo admite evidencia/);
});

test('una sesión con el mercante liberado sigue rechazando la misma necesidad',async t=>{
  const {rules,page,plan,reservation,request}=scenario();
  let s;
  const ref=createOffline(join(dir(t,()=>s?.close()),'current.sqlite'),scope,rules);
  s=openOffline(ref,scope);
  s.capture(page);
  s.propose(plan);
  s.reserve(reservation);
  await s.tryOnce(request,at(3),()=>{});
  s.recordEvidence(free);
  const cut=s.review(at(160));
  assert.deepEqual(numbers(cut),numbers(trial([free]).view));
  assert.throws(()=>s.propose({...plan,eventId:'p2',operationId:'op-2',proposalId:'plan-2',
    stateVersion:String(cut.version),recordedAt:at(160),expiresAt:at(210)}),/Tramo/);
  const repeat=await s.tryOnce({...request,attemptId:'new-key'},at(160),()=>assert.fail());
  assert.equal(repeat.reason,'already_attempted');
  assert.deepEqual(s.review(at(160)),cut);
});

test('la sesión persistente da los mismos saldos y no descuenta de nuevo tras leer ambas ciudades',async t=>{
  const {rules,page,plan,reservation,request}=scenario();
  let s;
  const ref=createOffline(join(dir(t,()=>s?.close()),'current.sqlite'),scope,rules);
  s=openOffline(ref,scope);
  s.capture(page);
  s.propose(plan);
  s.reserve(reservation);
  let calls=0;
  await s.tryOnce(request,at(3),()=>{calls++;});
  const branch=trial([link,departure,receipt]).view;
  for(const e of [link,departure,receipt,resend(receipt,155)])s.recordEvidence(e);
  const before=s.review(at(160));
  assert.deepEqual(before.operations,branch.operations);
  assert.deepEqual(before.balances,branch.balances);
  const updated=structuredClone(page);
  updated.captureId='renewed';
  updated.recordedAt=at(171);
  updated.fleet.observedAt=at(170);
  for(const [i,c] of updated.cities.entries()){
    c.stocks.wine=[570,490][i];
    for(const k of Object.keys(c.field_times))c.field_times[k]=at(170);
  }
  s.capture(updated);
  s.recordEvidence(resend(receipt,180));
  assert.deepEqual(numbers(s.review(at(180))),[0,0,570,0,610,0,1]);
  assert.deepEqual(s.review(at(180)).commitments,[]);
  assert.equal((await s.tryOnce(request,at(180),()=>{calls++;})).outcome,'replay');
  assert.equal(calls,1);
});

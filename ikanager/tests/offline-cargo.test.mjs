import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {examples,recoverTrips,completeOne} from '../examples/offline-cargo.mjs';
import {scenario} from '../examples/offline-case.mjs';
import {sampleEvidence} from '../examples/offline-evidence.mjs';
import {evidenceTrial} from '../src/offline-evidence.mjs';
import {createOffline,openOffline} from '../src/offline-session.mjs';

test('tras recuperar un turno, resolver un viaje no acredita ni libera el otro',async()=>{
  const original=await recoverTrips(),before=structuredClone(original);
  assert.deepEqual(original.calls,['east','west']);
  assert.deepEqual(original.view.operations.map(o=>o.status),['unknown','unknown']);
  for(const [i,t] of examples.entries()) {
    const {view}=completeOne(original,t.id);
    assert.equal(view.deliveries,1);
    assert.equal(view.operations[i].status,'delivered');
    assert.deepEqual(view.operations[1-i],before.view.operations[1-i]);
    assert.deepEqual(view.commitments[1-i],before.view.commitments[1-i]);
    assert.deepEqual(view.imports.map(e=>[e.operationId,e.cityId,e.resource,e.units]),
      [[t.id,t.to,t.resource,t.units]]);
    assert.deepEqual(original,before);
  }
});

test('la búsqueda sin movimiento y la lectura posterior no autorizan repetir el intento',async()=>{
  const {view,calls}=await recoverTrips({trips:[
    {id:'north',from:'C',to:'B',resource:'crystal',units:840,ships:2,cited:false}
  ]});
  assert.deepEqual(calls,['north']);
  const [op]=view.operations;
  assert.equal(op.status,'unknown');
  assert.ok(op.blockDuplicate&&op.protectCargo&&op.protectShips);
  assert.equal(view.deliveries,0);
  assert.deepEqual(view.commitments,[{operationId:'north',cargo:{crystal:840},space:{crystal:840},ships:2}]);
});

test('un mismo trayecto conserva presupuestos por material y separa el vino',async()=>{
  const {view}=await recoverTrips({trips:examples.map((t,i)=>({...t,from:'A',to:'B',resource:i?'wine':'wood'}))});
  assert.deepEqual(view.balances.map(b=>[b.cityId,b.resource,b.available,b.inbound]),
    [['A','wood',4363,0],['A','wine',3358,0],['B','wood',5000,320],['B','wine',5000,820]]);
});

test('un justificante del mismo importe y otro material exige revisión',async()=>{
  const {parent,view}=await recoverTrips(),{at}=scenario();
  const proof=sampleEvidence(view.operations[0],at);
  proof.receipt.fact.cargo={sulfur:320};
  const trial=evidenceTrial(parent,'mismatch',at(160),[proof.link,proof.departure,proof.receipt]);
  assert.deepEqual(trial.view.operations.map(o=>o.status),['review','unknown']);
  assert.deepEqual(trial.view.imports,[]);
  assert.equal(trial.view.deliveries,0);
  assert.deepEqual(trial.view.commitments[1],view.commitments[1]);
});

test('carga mixta indivisible, mínimo por material y lectura completa',t=>{
  const dir=mkdtempSync(join(tmpdir(),'mixed-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true,maxRetries:3}));
  const {scope,rules,page,at,plan,reservation}=scenario();
  rules.resources=['wood','wine'];
  rules.floors=[{cityId:'A',resource:'wood',units:50}];
  for(const c of page.cities)for(const k of ['stocks','capacity','production_per_hour']){
    c[k].wood=k==='stocks'?200:c[k].wine;
    c.field_times[k+'.wood']=at(0);
  }
  for(const units of [151,150]){
    const ref=createOffline(join(dir,units+'.sqlite'),scope,rules);
    const s=openOffline(ref,scope);
    try {
      const bad=structuredClone(page);
      delete bad.cities[0].field_times['stocks.wood'];
      assert.throws(()=>s.capture(bad));
      s.capture(page);
      const proposal=structuredClone(plan);
      proposal.intent.lines.push({resource:'wood',needId:'wood-line',offset:0,units,total:units});
      proposal.ranks.push({...proposal.ranks[0]});
      s.propose(proposal);
      const result=s.reserve(reservation),view=s.review(at(2));
      assert.deepEqual(s.reservationStatus(reservation.reservationId),result);
      if(units===151) {
        assert.equal(result.reason,'stock_short');
        assert.deepEqual(view.commitments,[]);
      } else {
        assert.ok(result.accepted);
        assert.deepEqual(view.commitments[0].cargo,{wood:150,wine:330});
        assert.deepEqual(view.commitments[0].space,{wood:150,wine:330});
      }
    } finally {s.close();}
  }
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openLedger} from '../src/store.mjs';
import {scenario} from '../examples/offline-case.mjs';
import {historyPages,measure} from '../examples/offline-history.mjs';
import {createOffline,openOffline,restoreForReview} from '../src/offline-session.mjs';
import {sampleEvidence} from '../examples/offline-evidence.mjs';

function fixture(t) {
  const x=scenario(),dir=mkdtempSync(join(tmpdir(),'series-')),sessions=[];
  const ref=createOffline(join(dir,'live.sqlite'),x.scope,x.rules);
  t.after(()=>{
    for(const s of sessions)s.close();
    rmSync(dir,{recursive:true,force:true,maxRetries:3});
  });
  const open=copy=>{
    const s=openOffline(ref,x.scope,copy);
    sessions.push(s);
    return s;
  };
  return {...x,dir,open,s:open()};
}

for(const field of ['stocks.wine','stocks.wood','capacity.wine','production_per_hour.wine','wine_consumption_per_hour'])
  test('el último instante equivale al histórico con fuentes tardías · '+field,t=>{
    const store=openLedger(':memory:');
    t.after(()=>store.close());
    const {scope,at}=scenario();
    const city={...scope,cityId:'A'};
    store.saveCity({...city,name:'A'});
    const obs=store.observations;
    function put(id,stamp,known,value) {
      const row={id:'A',field_times:{[field]:at(stamp)}};
      const [group,material]=field.split('.');
      row[group]=material?{[material]:value}:value;
      obs.capture(scope,{...scope,cities:[row],source:'source-'+id,captureId:id,recordedAt:at(known)});
    }
    put('first',0,1,80);
    put('second',3,4,50);
    put('late',0,5,45);
    put('same',3,6,50);
    put('conflict',3,7,40);
    put('last',8,8,90);
    for(let i=0;i<=9;i++) {
      const full=obs.history(city,field,at(i));
      assert.deepEqual(obs.latest(city,field,at(i)),full.at(-1)??{status:'no_reading'});
    }
    assert.equal(obs.latest(city,field,at(6)).source,'source-second');
    assert.equal(obs.latest(city,field,at(7)).status,'conflict');
    assert.equal(obs.latest(city,field,at(8)).units,90);
  });

test('capturas agrupadas y separadas reproducen las mismas decisiones y la misma evidencia tardía',async t=>{
  const a=fixture(t),b=fixture(t),pages=historyPages(a,12);
  const individual=pages.map(p=>a.s.capture(p));
  assert.deepEqual(b.s.captureBatch(pages),individual);
  const compare=time=>{
    const snapshot=x=>{
      const {journalId,checksum,...v}=x.s.review(x.at(time));
      return {v,entries:JSON.parse(x.s.checkpoint()).entries};
    };
    assert.deepEqual(snapshot(a),snapshot(b));
  };
  compare(0);
  for(const {s,at,plan,reservation,request} of [a,b]) {
    s.propose({...plan,stateVersion:String(pages.length)});
    const hold=s.reserve(reservation);
    assert.ok(hold.accepted);
    assert.equal((await s.tryOnce({...request,expectedVersion:hold.version},at(3),()=>{})).outcome,'started');
  }
  compare(90);
  const proof=sampleEvidence(a.s.review(a.at(90)).operations[0],a.at);
  for(const event of [proof.link,proof.departure,proof.receipt,proof.receipt]){
    for(const {s} of [a,b])s.recordEvidence(event);
    compare(160);
  }
  const {copy,anchor}=b.s.exportCut(),v=b.s.review(b.at(160));
  assert.equal(v.deliveries,1);
  assert.equal(v.balances[0].debited,330);
  const restored=restoreForReview(join(b.dir,'late.sqlite'),b.scope,copy,b.at(160),anchor);
  assert.equal(restored.canWrite,false);
  assert.deepEqual(restored.view,v);
});

test('un conflicto en la última captura revierte las lecturas y el cursor del lote',t=>{
  const f=fixture(t),pages=historyPages(f,6),{s}=f;
  s.capture(pages.shift());
  const before=s.exportCut(),bad=structuredClone(pages.at(-1));
  bad.captureId='collision';
  bad.cities[1].stocks.wine++;
  assert.throws(()=>s.captureBatch([...pages,bad]),/contradictoria/);
  assert.deepEqual(s.exportCut(),before);
  assert.deepEqual(f.open().exportCut(),before);
  assert.equal(s.captureBatch(pages).at(-1).version,7);
});

test('un lote repetido conserva recibos y rechaza una clave con otro saldo',t=>{
  const f=fixture(t),pages=historyPages(f,4),{s}=f;
  const receipts=s.captureBatch(pages),cut=s.exportCut();
  assert.deepEqual(s.captureBatch(pages),receipts);
  assert.throws(()=>s.captureBatch([]));
  pages[1].cities[0].stocks.wine--;
  assert.throws(()=>s.captureBatch(pages),/reutilizada/);
  assert.deepEqual(s.exportCut(),cut);
});

test('la carga agrupada respeta la sincronización entre escritores',t=>{
  const f=fixture(t),pages=historyPages(f,2),other=f.open();
  f.s.captureBatch(pages.slice(0,2));
  assert.throws(()=>other.captureBatch(pages.slice(2)),{code:'stale_session'});
  assert.equal(other.synchronize(f.at(0)).version,2);
  assert.equal(other.captureBatch(pages.slice(2))[0].version,3);
  assert.equal(f.s.synchronize(f.at(0)).sequence,3);
});

test('la medición contrasta cinco restauraciones y mantiene el intento único',async()=>{
  const result=await measure(3);
  assert.equal(result.entries,7);
  assert.equal(result.repeatedCalls,0);
  assert.equal(result.restorations,5);
  assert.ok(result.copyBytes>result.summaryBytes&&result.reviewBytes>result.summaryBytes);
  for(const [key,values] of Object.entries(result.samplesMs)) {
    assert.equal(values.length,5);
    assert.equal(result.medianMs[key],[...values].sort((a,b)=>a-b)[2]);
  }
});

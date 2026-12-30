// H3.5 · Carga sintética para medir el coste de reproducir el diario completo.
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,statSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {scenario} from './offline-case.mjs';
import {createOffline,openOffline,restoreForReview} from '../src/offline-session.mjs';
import {brief} from '../src/offline-model.mjs';

export function historyPages({page,at},count) {
  assert.ok(Number.isSafeInteger(count)&&count>=0);
  return Array.from({length:count+1},(_,i)=>{
    const stamp=at(i-count),p=structuredClone(page);
    p.captureId='sample-'+i;
    p.recordedAt=p.fleet.observedAt=stamp;
    for(const c of p.cities)for(const path of Object.keys(c.field_times))c.field_times[path]=stamp;
    return p;
  });
}

function timed(sample,fn) {
  const start=performance.now();
  const result=fn();
  sample.push(+(performance.now()-start).toFixed(3));
  return result;
}
const bytes=value=>Buffer.byteLength(JSON.stringify(value));
const median=samples=>[...samples].sort((a,b)=>a-b)[2];

export async function measure(count) {
  const dir=mkdtempSync(join(tmpdir(),'offline-history-'));
  const model=scenario(),{scope,rules,at,plan,reservation,request}=model;
  const times={open:[],review:[],restore:[]};
  let s,calls=0;
  try {
    const ref=createOffline(join(dir,'live.sqlite'),scope,rules);
    s=openOffline(ref,scope);
    const readings=s.captureBatch(historyPages(model,count));
    assert.equal(readings.at(-1).version,count+1);
    s.propose({...plan,stateVersion:String(count+1)});
    const hold=s.reserve(reservation);
    assert.ok(hold.accepted);
    const command={...request,expectedVersion:hold.version};
    const simulate=()=>calls++;
    assert.equal((await s.tryOnce(command,at(3),simulate)).outcome,'started');
    const {copy,anchor}=s.exportCut(),expected=s.review(at(90));
    assert.equal(expected.sequence,count+4);
    assert.deepEqual([expected.attempts,expected.deliveries,expected.operations[0].status],[1,0,'unknown']);
    assert.equal(expected.balances[0].reserved,plan.intent.lines[0].units);
    s.close();
    for(let i=0;i<5;i++){
      s=timed(times.open,()=>openOffline(ref,scope));
      const view=timed(times.review,()=>s.review(at(90)));
      assert.deepEqual(view,expected);
      if(i===0)assert.equal((await s.tryOnce(command,at(90),simulate)).outcome,'replay');
      s.close();
      const path=join(dir,'archive-'+i+'.sqlite');
      const restored=timed(times.restore,()=>restoreForReview(path,scope,copy,at(90),anchor));
      assert.equal(restored.canWrite,false);
      assert.deepEqual(restored.view,expected);
    }
    assert.equal(calls,1);
    const summary=brief(expected);
    assert.equal(summary.canWrite,false);
    assert.deepEqual(summary.commitments,expected.commitments);
    assert.ok(summary.operations[0].blockDuplicate);
    return {refreshes:count,entries:expected.sequence,copyBytes:Buffer.byteLength(copy),
      databaseBytes:statSync(ref.file).size,headBytes:statSync(ref.file+'.head.sqlite').size,
      reviewBytes:bytes(expected),summaryBytes:bytes(summary),samplesMs:times,
      medianMs:{open:median(times.open),review:median(times.review),restore:median(times.restore)},
      restorations:times.restore.length,repeatedCalls:calls-1};
  } finally {s?.close();rmSync(dir,{recursive:true,force:true,maxRetries:3});}
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  for(const n of [0,100,1000,5000])console.log(JSON.stringify(await measure(n)));
}

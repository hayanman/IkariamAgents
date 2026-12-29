// H2.6 · Medir el coste de consultar un intento tras recuperar una historia
// de lecturas. El tiempo es informativo, nunca decide si una prueba pasa.
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {account,at,reading,transport} from './attempt-case.mjs';
import {reservationBook} from '../src/reservations.mjs';
import {createSessionJournal,openTransportSession} from '../src/attempt-journal.mjs';

function history(count) {
  function sample(i) {
    const s=reading();
    const stamp=new Date(Date.parse(at(0))+(i-count)*1000).toISOString().replace('.000Z','Z');
    s.recordedAt=s.fleet.observedAt=stamp;
    for(const row of s.balances)row.observedAt=stamp;
    s.version+=i;
    return s;
  }
  const b=reservationBook(account,sample(0));
  for(let i=1;i<=count;i++)b.refresh(sample(i));
  const {proposal,reservation,command}=transport('one',b.review(at(0)).version);
  b.record(proposal);
  assert.ok(b.reserveBatch([reservation])[0].accepted);
  return {snapshot:b.snapshot(),command};
}

async function measure(dir,count) {
  const {snapshot,command}=history(count);
  const ref=createSessionJournal(join(dir,count+'.sqlite'),account,snapshot);
  const j=openTransportSession(ref,account);
  let copy;
  try {
    assert.equal((await j.tryOnce(command,at(2),()=>{})).outcome,'started');
    copy=j.checkpoint();
  } finally {j.close();}
  const k=openTransportSession(ref,account,copy);
  try {
    const expected=k.review(at(3));
    assert.deepEqual([expected.attempts,expected.deliveries,expected.operations[0].status],[1,0,'unknown']);
    const times=[];
    for(let i=0;i<5;i++) {
      const start=performance.now();
      const v=k.review(at(3));
      times.push(performance.now()-start);
      assert.deepEqual(v,expected);
    }
    const result=await k.tryOnce(command,at(3),()=>assert.fail('Llamada repetida'));
    assert.equal(result.outcome,'replay');
    return {refreshes:count,bytes:Buffer.byteLength(copy),medianReviewMs:+times.sort((a,b)=>a-b)[2].toFixed(2)};
  } finally {k.close();}
}

const dir=mkdtempSync(join(tmpdir(),'history-'));
try {
  for(const n of [0,100,1000,5000])console.log(JSON.stringify(await measure(dir,n)));
} finally {rmSync(dir,{recursive:true,force:true});}

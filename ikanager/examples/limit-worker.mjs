// H2.6 · Cada proceso mantiene su propio cursor y espera a sus competidores.
import {readFileSync,appendFileSync} from 'node:fs';
import {once} from 'node:events';
import assert from 'node:assert/strict';
import {openTransportSession} from '../src/attempt-journal.mjs';

const [bundle,trace]=process.argv.slice(2);
const {ref,account,copy,command,receipt,at,rounds}=JSON.parse(readFileSync(bundle,'utf8'));
const j=openTransportSession(ref,account,copy);
const simulate=r=>appendFileSync(trace,r.request.attemptId+'\n');
try {
  if(command) {
    // Incluso con una orden de versión correcta, la sesión sigue atrasada.
    assert.equal((await j.tryOnce(command,at,simulate)).reason,'stale_session');
  }
  const v=j.synchronize(at);
  const go=once(process,'message');
  process.send({ready:v.sequence});
  await go;
  const counts={};
  for(let i=0;i<rounds;i++) {
    let outcome;
    if(command) {
      const result=await j.tryOnce(command,at,simulate);
      outcome=result.reason??result.outcome;
    } else {
      try {outcome=j.record(receipt).inserted?'inserted':'duplicate';}
      catch(e) {
        if(e.code!=='stale_session')throw e;
        outcome=e.code;
      }
    }
    counts[outcome]=(counts[outcome]??0)+1;
    if(outcome==='stale_session'&&i+1<rounds)j.synchronize(at);
  }
  process.send({counts});
} finally {
  j.close();
  if(process.connected)process.disconnect();
}

// Se abre la sesión en otro proceso para comprobar la competencia por la reserva.
import {once} from 'node:events';
import {appendFileSync,readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {interruptHere} from '../examples/interrupt.mjs';
import {account,at,prepared} from '../examples/attempt-case.mjs';
import {openTransportSession} from '../src/attempt-journal.mjs';

const [bundle,trace,mode]=process.argv.slice(2);
const {ref,checkpoint}=JSON.parse(readFileSync(bundle,'utf8'));
const j=openTransportSession(ref,account,checkpoint);
try {
  if(mode==='race') {
    const ready=once(process,'message');
    process.send('ready');
    await ready;
  } else {
    const exec=DatabaseSync.prototype.exec;
    DatabaseSync.prototype.exec=function(sql) {
      if(sql==='COMMIT'&&mode==='before')interruptHere(mode);
      const value=exec.call(this,sql);
      if(sql==='COMMIT'&&mode==='after')interruptHere(mode);
      return value;
    };
  }
  const decision=await j.tryOnce(prepared().command,at(2),
    r=>appendFileSync(trace,r.request.attemptId+'\n'));
  if(mode==='race')process.send(decision.reason??decision.outcome);
} finally {
  j.close();
  if(process.connected)process.disconnect();
}

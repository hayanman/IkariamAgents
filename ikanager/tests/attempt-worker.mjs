// Proceso desechable. El punto de fallo pertenece solo a la prueba.
import {appendFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {once} from 'node:events';
import {openAttemptJournal} from '../src/attempt-journal.mjs';
import {account,at,transport} from '../examples/attempt-case.mjs';

const [path,trace,mode]=process.argv.slice(2);
const db=openAttemptJournal(path,account);
const {command}=transport();
if(mode==='race') {
  const wait=once(process,'message');
  process.send('ready');
  await wait;
} else {
  const exec=DatabaseSync.prototype.exec;
  DatabaseSync.prototype.exec=function(sql) {
    if(sql==='COMMIT'&&mode==='before_commit')process.kill(process.pid,'SIGKILL');
    const result=exec.call(this,sql);
    if(sql==='COMMIT'&&mode==='after_commit')process.kill(process.pid,'SIGKILL');
    return result;
  };
}
try {
  const result=await db.tryOnce(command,at(2),r=>{
    appendFileSync(trace,r.request.attemptId+'\n');
    if(mode==='after_call')process.kill(process.pid,'SIGKILL');
  });
  if(mode==='race')process.send(result.outcome);
} finally {
  db.close();
  if(process.connected)process.disconnect();
}

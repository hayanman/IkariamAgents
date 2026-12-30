// Proceso desechable. El fallo se inyecta solo sobre la conexión de ensayo.
import {DatabaseSync} from 'node:sqlite';
import {appendFileSync,readFileSync} from 'node:fs';
import {join} from 'node:path';
import {openOffline} from '../src/offline-session.mjs';

const [dir,mode]=process.argv.slice(2);
const {ref,scope,request,at}=JSON.parse(readFileSync(join(dir,'worker.json'),'utf8'));
const app=openOffline(ref,scope);
import {interruptHere} from '../examples/interrupt.mjs';
const stop=()=>interruptHere(mode);
const exec=DatabaseSync.prototype.exec;
DatabaseSync.prototype.exec=function(sql) {
  const committing=sql==='COMMIT'&&this.location()===ref.file;
  if(committing&&mode==='before')stop();
  const result=exec.call(this,sql);
  if(committing&&mode==='after')stop();
  return result;
};
try {
  const result=await app.tryOnce(request,at,r=>{
    appendFileSync(join(dir,'calls'),r.request.attemptId+'\n');
  });
  if(mode==='called')stop();
  console.log(result.outcome);
} finally {app.close();}

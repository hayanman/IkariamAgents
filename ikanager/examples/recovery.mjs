// H2.5 · Dos sesiones y una consulta en otra carpeta, sin conexión al juego.
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import assert from 'node:assert/strict';
import {createSessionJournal,openTransportSession} from '../src/attempt-journal.mjs';
import {recoverPublishedSession} from '../src/session-recovery.mjs';
import {account,at,prepared} from './attempt-case.mjs';

const dir=mkdtempSync(join(tmpdir(),'example-'));
const {snapshot,command}=prepared();
let calls=0,previous,confirmed,checksum;
const simulate=()=>calls++;
try {
  const ref=createSessionJournal(join(dir,'journal.sqlite'),account,snapshot);
  const a=openTransportSession(ref,account);
  try {
    previous=a.checkpoint(); // Solo constaba la reserva.
    await a.tryOnce(command,at(2),simulate);
    a.record({kind:'evidence',eventId:'search',recordedAt:at(3),fact:{...account,
      kind:'search',source:'movements',caseId:command.attemptId,evidenceId:'lookup',
      observedAt:at(3),result:'not_found'}});
    confirmed=a.checkpoint();
    // El anfitrión guarda esta huella aparte cuando confirma la publicación.
    checksum=JSON.parse(confirmed).checksum;
  } finally {a.close();}

  const b=openTransportSession(ref,account,previous);
  try {
    const {recovery}=b.review(at(4));
    const first=await b.tryOnce(command,at(4),simulate);
    console.log({recovery,first});
    const v=b.synchronize(at(4));
    const second=await b.tryOnce(command,at(4),simulate);
    console.log({status:v.operations[0].status,next:v.operations[0].next,outcome:second.outcome,calls});
    assert.deepEqual([first.reason,second.outcome,calls],['stale_session','replay',1]);
  } finally {b.close();}
} finally {rmSync(dir,{recursive:true,force:true});}

// Sin acceso a los archivos operativos se puede consultar el corte publicado.
const report=recoverPublishedSession(account,at(4),{previous,confirmed,checksum});
assert.equal(report.canWrite,false);
console.log(report);
